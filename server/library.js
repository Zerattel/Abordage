// server/library.js
// ============================================================
//  БИБЛИОТЕКА КОНТЕНТА: карты, персонажи и картинки лежат в папке content/ (она в .gitignore).
//  Этот модуль используют ДВЕ программы:
//    * редактор (editor/server.js) - читает и пишет всё;
//    * игровой сервер (server/index.js) - даёт Рассказчику читать библиотеку,
//      а игрокам - только картинки из content/media (аватары и фоны).
//
//  Главное правило: наружу из папки content/ выйти нельзя. Любой путь от браузера
//  проходит через safePath(): никаких "..", скрытых папок и ссылок-обманок.
// ============================================================
const fs = require('fs');
const path = require('path');
const express = require('express');

const ROOT = path.resolve(process.env.ABORDAGE_CONTENT || path.join(__dirname, '..', 'content'));
const LEGACY_PRESETS = path.resolve(path.join(__dirname, '..', 'presets'));
const DEFAULT_DIRS = ['maps', 'characters', 'media/avatars', 'media/maps'];

const IMG_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const MAX_JSON = 8 * 1024 * 1024;
const MAX_MEDIA = 25 * 1024 * 1024;
const MAX_LIST = 1000;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

class LibError extends Error {
    constructor(message, status = 400) { super(message); this.status = status; }
}

// ---------------- ПУТИ ----------------
function validName(name) {
    if (typeof name !== 'string') return false;
    if (!name || name.length > 120) return false;
    if (name === '.' || name === '..' || name.startsWith('.')) return false;
    if (/[\\/:*?"<>|\u0000-\u001f]/.test(name)) return false;
    if (/[. ]$/.test(name)) return false;
    if (RESERVED.test(name)) return false;
    return true;
}

// Превращает любой ввод пользователя в безопасное имя файла/папки
function cleanName(name, fallback = 'Без названия') {
    let n = String(name == null ? '' : name).normalize('NFC')
        .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').replace(/\s+/g, ' ').replace(/^\.+/, '').replace(/[. ]+$/, '').trim().slice(0, 100);
    if (!n || RESERVED.test(n)) n = fallback;
    return n;
}

// Относительный путь "maps/Кампания/карта.json" -> { full, rel }. Всё остальное - ошибка.
function safePath(rel) {
    if (rel == null) rel = '';
    if (typeof rel !== 'string' || rel.includes('\u0000')) throw new LibError('Некорректный путь');
    const parts = rel.replace(/\\/g, '/').split('/').filter((p) => p !== '' && p !== '.');
    for (const p of parts) if (!validName(p)) throw new LibError('Недопустимое имя в пути: ' + p);
    const full = path.join(ROOT, ...parts);
    if (full !== ROOT && !full.startsWith(ROOT + path.sep)) throw new LibError('Путь вне библиотеки', 403);
    // Защита от символических ссылок, уводящих за пределы папки
    let probe = full;
    while (!fs.existsSync(probe) && probe !== ROOT) probe = path.dirname(probe);
    const realRoot = fs.realpathSync(ROOT);
    const realProbe = fs.realpathSync(probe);
    if (realProbe !== realRoot && !realProbe.startsWith(realRoot + path.sep)) throw new LibError('Путь вне библиотеки', 403);
    return { full, rel: parts.join('/') };
}

function ensureLibrary() {
    fs.mkdirSync(ROOT, { recursive: true });
    for (const d of DEFAULT_DIRS) fs.mkdirSync(path.join(ROOT, ...d.split('/')), { recursive: true });
    return ROOT;
}

// ---------------- ТИПЫ ФАЙЛОВ ----------------
function detectKind(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return 'json';
    if (obj.kind === 'map' || obj.kind === 'character') return obj.kind;
    if (Array.isArray(obj.grid)) return 'map';
    if (obj.name !== undefined && (obj.maxHp !== undefined || obj.mobility !== undefined || obj.affiliation !== undefined)) return 'character';
    return 'json';
}

function sniffImage(buf) {
    if (buf.length < 12) return null;
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return '.png';
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return '.jpg';
    if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return '.webp';
    if (buf.toString('ascii', 0, 3) === 'GIF') return '.gif';
    return null;
}

const previewCache = new Map(); // path|mtime|size -> preview
function filePreview(full, rel, st) {
    const ext = path.extname(full).toLowerCase();
    if (IMG_EXT.has(ext)) return { kind: 'image' };
    if (ext !== '.json') return null;
    const key = full + '|' + st.mtimeMs + '|' + st.size;
    if (previewCache.has(key)) return previewCache.get(key);
    let out = { kind: 'json' };
    try {
        if (st.size > MAX_JSON) throw new Error('big');
        const obj = JSON.parse(fs.readFileSync(full, 'utf8'));
        const kind = detectKind(obj);
        out = { kind };
        if (kind === 'map') {
            const rows = (Array.isArray(obj.grid) ? obj.grid : []).slice(0, 100).map((r) => (Array.isArray(r) ? r.slice(0, 100).map((v) => (Number.isInteger(v) && v >= 0 && v <= 9 ? v : 1)).join('') : ''));
            out.map = {
                size: obj.size || rows.length, round: obj.currentRound || 1, rows,
                ents: (Array.isArray(obj.entities) ? obj.entities : []).slice(0, 200).map((e) => [e.x | 0, e.y | 0, String(e.affiliation || 'enemy')[0]]),
                background: typeof obj.background === 'string' ? obj.background : ''
            };
            out.title = obj.name || '';
        } else if (kind === 'character') {
            out.character = {
                name: String(obj.name || ''), avatarUrl: typeof obj.avatarUrl === 'string' ? obj.avatarUrl : '',
                affiliation: String(obj.affiliation || 'enemy'), maxHp: obj.maxHp | 0, mobility: obj.mobility | 0
            };
        }
    } catch (e) { out = { kind: 'broken' }; }
    if (previewCache.size > 2000) previewCache.clear();
    previewCache.set(key, out);
    return out;
}

// ---------------- ЧТЕНИЕ ----------------
function listDir(rel) {
    const { full, rel: r } = safePath(rel);
    if (!fs.existsSync(full) || !fs.statSync(full).isDirectory()) throw new LibError('Папка не найдена', 404);
    const dirs = [], files = [];
    for (const ent of fs.readdirSync(full, { withFileTypes: true })) {
        if (ent.name.startsWith('.') || !validName(ent.name)) continue;
        const childRel = r ? r + '/' + ent.name : ent.name;
        if (ent.isDirectory()) {
            let count = 0;
            try { count = fs.readdirSync(path.join(full, ent.name)).filter((n) => !n.startsWith('.')).length; } catch (e) { /* пусто */ }
            dirs.push({ name: ent.name, path: childRel, count });
        } else if (ent.isFile()) {
            const ext = path.extname(ent.name).toLowerCase();
            if (ext !== '.json' && !IMG_EXT.has(ext)) continue;
            if (files.length >= MAX_LIST) break;
            const st = fs.statSync(path.join(full, ent.name));
            const pv = filePreview(path.join(full, ent.name), childRel, st) || { kind: 'json' };
            files.push(Object.assign({ name: ent.name, path: childRel, ext, size: st.size, mtime: st.mtimeMs }, pv));
        }
    }
    const byName = (a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true });
    dirs.sort(byName); files.sort(byName);
    return { path: r, dirs, files };
}

function treeOf(rel, depth = 0) {
    const { full, rel: r } = safePath(rel);
    const node = { name: r ? r.split('/').pop() : 'Библиотека', path: r, children: [] };
    if (depth >= 8) return node;
    for (const ent of fs.readdirSync(full, { withFileTypes: true })) {
        if (!ent.isDirectory() || ent.name.startsWith('.') || !validName(ent.name)) continue;
        node.children.push(treeOf(r ? r + '/' + ent.name : ent.name, depth + 1));
    }
    node.children.sort((a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true }));
    return node;
}

function readJson(rel) {
    const { full } = safePath(rel);
    if (path.extname(full).toLowerCase() !== '.json') throw new LibError('Это не JSON-файл');
    if (!fs.existsSync(full)) throw new LibError('Файл не найден', 404);
    if (fs.statSync(full).size > MAX_JSON) throw new LibError('Файл слишком большой', 413);
    try { return JSON.parse(fs.readFileSync(full, 'utf8')); } catch (e) { throw new LibError('Файл повреждён (не читается как JSON)', 422); }
}

// ---------------- ЗАПИСЬ ----------------
function writeJson(rel, obj, { overwrite = true } = {}) {
    const { full, rel: r } = safePath(rel);
    if (path.extname(full).toLowerCase() !== '.json') throw new LibError('Файл должен иметь расширение .json');
    if (!overwrite && fs.existsSync(full)) throw new LibError('Файл с таким именем уже есть', 409);
    const text = JSON.stringify(obj, null, 2);
    if (Buffer.byteLength(text) > MAX_JSON) throw new LibError('Слишком большой файл', 413);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    const tmp = full + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, text, 'utf8');
    fs.renameSync(tmp, full);
    return r;
}

function makeDir(rel) {
    const { full, rel: r } = safePath(rel);
    if (!r) throw new LibError('Укажите имя папки');
    if (fs.existsSync(full)) throw new LibError('Такая папка уже есть', 409);
    fs.mkdirSync(full, { recursive: true });
    return r;
}

function renameEntry(fromRel, toRel) {
    const a = safePath(fromRel), b = safePath(toRel);
    if (!a.rel || !b.rel) throw new LibError('Нельзя переименовать корень');
    if (!fs.existsSync(a.full)) throw new LibError('Не найдено', 404);
    if (fs.existsSync(b.full)) throw new LibError('Файл или папка с таким именем уже есть', 409);
    if (fs.statSync(a.full).isFile() && path.extname(a.full).toLowerCase() !== path.extname(b.full).toLowerCase()) throw new LibError('Расширение файла менять нельзя');
    if (b.full.startsWith(a.full + path.sep)) throw new LibError('Нельзя переместить папку саму в себя');
    fs.mkdirSync(path.dirname(b.full), { recursive: true });
    fs.renameSync(a.full, b.full);
    return b.rel;
}

// Удаление = перенос в скрытую корзину content/.trash (можно достать руками)
function removeEntry(rel) {
    const a = safePath(rel);
    if (!a.rel) throw new LibError('Нельзя удалить корень');
    if (!fs.existsSync(a.full)) throw new LibError('Не найдено', 404);
    const trash = path.join(ROOT, '.trash');
    fs.mkdirSync(trash, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    fs.renameSync(a.full, path.join(trash, stamp + '__' + path.basename(a.full)));
    return true;
}

function uniqueName(dirFull, name) {
    if (!fs.existsSync(path.join(dirFull, name))) return name;
    const ext = path.extname(name), base = name.slice(0, name.length - ext.length);
    for (let i = 2; i < 1000; i++) {
        const n = `${base}-${i}${ext}`;
        if (!fs.existsSync(path.join(dirFull, n))) return n;
    }
    throw new LibError('Не удалось подобрать имя файла');
}

// Сохраняем картинку. Тип определяем по содержимому, а не по расширению от пользователя.
function saveImage(dirRel, name, buf, { overwrite = false } = {}) {
    if (!Buffer.isBuffer(buf) || !buf.length) throw new LibError('Пустой файл');
    if (buf.length > MAX_MEDIA) throw new LibError('Файл больше 25 МБ', 413);
    const real = sniffImage(buf);
    if (!real) throw new LibError('Это не картинка (поддерживаются PNG, JPG, WEBP, GIF)', 415);
    const dir = safePath(dirRel);
    const base = cleanName(path.basename(String(name || 'image'), path.extname(String(name || ''))), 'image');
    const fileName = base + real;
    fs.mkdirSync(dir.full, { recursive: true });
    const finalName = overwrite ? fileName : uniqueName(dir.full, fileName);
    const target = safePath((dir.rel ? dir.rel + '/' : '') + finalName);
    fs.writeFileSync(target.full, buf);
    return target.rel;
}

async function fetchBytes(url) {
    let u;
    try { u = new URL(url); } catch (e) { throw new LibError('Некорректная ссылка'); }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new LibError('Нужна ссылка http(s)');
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 20000);
    try {
        const res = await fetch(u, { signal: ctl.signal, redirect: 'follow', headers: { 'user-agent': 'Abordage-Editor/1.0' } });
        if (!res.ok) throw new LibError('Сервер картинки ответил ' + res.status, 502);
        const declared = Number(res.headers.get('content-length') || 0);
        if (declared > MAX_MEDIA) throw new LibError('Файл больше 25 МБ', 413);
        const chunks = []; let total = 0;
        for await (const c of res.body) {
            total += c.length;
            if (total > MAX_MEDIA) throw new LibError('Файл больше 25 МБ', 413);
            chunks.push(c);
        }
        return Buffer.concat(chunks);
    } catch (e) {
        if (e instanceof LibError) throw e;
        throw new LibError('Не удалось скачать: ' + (e.name === 'AbortError' ? 'время вышло' : e.message), 502);
    } finally { clearTimeout(timer); }
}

// Один раз переносит старые пресеты из папки presets/ в content/characters
function migrateLegacyPresets() {
    ensureLibrary();
    if (!fs.existsSync(LEGACY_PRESETS)) return 0;
    const target = path.join(ROOT, 'characters');
    let n = 0;
    for (const f of fs.readdirSync(LEGACY_PRESETS)) {
        if (path.extname(f).toLowerCase() !== '.json') continue;
        const name = cleanName(f.replace(/^preset_/i, '').replace(/_in_/g, ' в ').replace(/_/g, ' '), 'персонаж').replace(/\.json$/i, '') + '.json';
        const dest = path.join(target, name);
        if (fs.existsSync(dest)) continue;
        try {
            const obj = JSON.parse(fs.readFileSync(path.join(LEGACY_PRESETS, f), 'utf8'));
            if (obj && typeof obj === 'object') {
                if (!obj.presets && Array.isArray(obj.attackPresets) && obj.attackPresets.length) obj.presets = obj.attackPresets;
                obj.kind = 'character';
                fs.writeFileSync(dest, JSON.stringify(obj, null, 2), 'utf8');
                n++;
            }
        } catch (e) { /* битый старый файл пропускаем */ }
    }
    return n;
}

// ---------------- HTTP ----------------
function createRouter({ write = false, guard = null } = {}) {
    const r = express.Router();
    if (guard) r.use(guard);
    const wrap = (fn) => async (req, res) => {
        try { res.json(await fn(req, res)); }
        catch (e) {
            const status = e instanceof LibError ? e.status : 500;
            if (!(e instanceof LibError)) console.error('[LIBRARY]', e);
            res.status(status).json({ error: e instanceof LibError ? e.message : 'Внутренняя ошибка' });
        }
    };
    const q = (req, k) => (typeof req.query[k] === 'string' ? req.query[k] : '');

    r.get('/tree', wrap(() => treeOf('')));
    r.get('/list', wrap((req) => listDir(q(req, 'path'))));
    r.get('/file', wrap((req) => readJson(q(req, 'path'))));
    r.get('/raw', (req, res) => {
        try {
            const { full } = safePath(q(req, 'path'));
            if (!IMG_EXT.has(path.extname(full).toLowerCase()) || !fs.existsSync(full)) throw new LibError('Нет такой картинки', 404);
            res.setHeader('X-Content-Type-Options', 'nosniff');
            res.sendFile(full);
        } catch (e) { res.status(e instanceof LibError ? e.status : 500).json({ error: e.message }); }
    });

    if (write) {
        const json = express.json({ limit: '9mb' });
        const raw = express.raw({ type: () => true, limit: '26mb' });
        r.post('/json', json, wrap((req) => {
            const p = writeJson(q(req, 'path'), req.body, { overwrite: q(req, 'overwrite') !== '0' });
            return { ok: true, path: p };
        }));
        r.post('/mkdir', json, wrap((req) => ({ ok: true, path: makeDir(String((req.body || {}).path || '')) })));
        r.post('/rename', json, wrap((req) => ({ ok: true, path: renameEntry(String((req.body || {}).from || ''), String((req.body || {}).to || '')) })));
        r.post('/delete', json, wrap((req) => { removeEntry(String((req.body || {}).path || '')); return { ok: true }; }));
        r.post('/upload', raw, wrap((req) => ({ ok: true, path: saveImage(q(req, 'dir'), q(req, 'name'), req.body, { overwrite: q(req, 'overwrite') === '1' }) })));
        r.post('/import-url', json, wrap(async (req) => {
            const b = req.body || {};
            const buf = await fetchBytes(String(b.url || ''));
            let nameHint = 'image';
            try { nameHint = decodeURIComponent(new URL(b.url).pathname.split('/').pop() || 'image'); } catch (e) { /* ок */ }
            return { ok: true, path: saveImage(String(b.dir || 'media/avatars'), b.name || nameHint, buf) };
        }));
        r.get('/proxy', async (req, res) => {
            try {
                const buf = await fetchBytes(q(req, 'url'));
                if (!sniffImage(buf)) throw new LibError('По ссылке не картинка', 415);
                res.setHeader('Content-Type', 'application/octet-stream');
                res.send(buf);
            } catch (e) { res.status(e instanceof LibError ? e.status : 500).json({ error: e.message }); }
        });
        r.post('/migrate-legacy', wrap(() => ({ ok: true, imported: migrateLegacyPresets() })));
    }
    return r;
}

module.exports = {
    ROOT, MEDIA_DIR: path.join(ROOT, 'media'), LibError, ensureLibrary, safePath, cleanName, validName,
    listDir, treeOf, readJson, writeJson, makeDir, renameEntry, removeEntry, saveImage, fetchBytes,
    sniffImage, detectKind, migrateLegacyPresets, createRouter
};
