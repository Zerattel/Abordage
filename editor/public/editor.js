// ============================================================
//  ЯДРО РЕДАКТОРА: запросы к серверу, окна, главный экран с библиотекой
// ============================================================
const h = (tag, props, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
        if (v == null || v === false) continue;
        if (k === 'class') e.className = v;
        else if (k === 'text') e.textContent = v;
        else if (k === 'style') e.style.cssText = v;
        else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
        else if (k === 'value') e.value = v;
        else e.setAttribute(k, v === true ? '' : v);
    }
    kids.flat().forEach((c) => { if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c))); });
    return e;
};
// Имя файла/папки без запрещённых символов (то же правило, что и на сервере)
const cleanName = (s, fb = 'Без названия') => {
    let n = String(s == null ? '' : s).normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').replace(/\s+/g, ' ').replace(/^\.+/, '').replace(/[. ]+$/, '').trim().slice(0, 100);
    return n || fb;
};
const joinPath = (a, b) => (a ? a + '/' + b : b);
const dirOf = (p) => p.split('/').slice(0, -1).join('/');
const baseOf = (p) => p.split('/').pop().replace(/\.[^.]+$/, '');

const App = (() => {
    const token = document.querySelector('meta[name="editor-token"]').content;
    const views = {};
    let current = null;
    let lastBrowserPath = '';

    // ---------------- запросы ----------------
    async function req(route, { method = 'GET', params, body, raw, asBlob } = {}) {
        const qs = params ? '?' + new URLSearchParams(params).toString() : '';
        const headers = { 'x-editor-token': token };
        let payload;
        if (raw) payload = raw; else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
        const res = await fetch('/api/library' + route + qs, { method, headers, body: payload });
        if (!res.ok) { let m = 'Ошибка ' + res.status; try { m = (await res.json()).error || m; } catch (e) { /* не JSON */ } throw new Error(m); }
        return asBlob ? res.blob() : res.json();
    }
    const api = {
        list: (path) => req('/list', { params: { path } }),
        tree: () => req('/tree'),
        file: (path) => req('/file', { params: { path } }),
        saveJson: (path, obj, overwrite = true) => req('/json', { method: 'POST', params: { path, overwrite: overwrite ? '1' : '0' }, body: obj }),
        mkdir: (path) => req('/mkdir', { method: 'POST', body: { path } }),
        rename: (from, to) => req('/rename', { method: 'POST', body: { from, to } }),
        del: (path) => req('/delete', { method: 'POST', body: { path } }),
        upload: (dir, name, blob, overwrite = false) => req('/upload', { method: 'POST', params: { dir, name, overwrite: overwrite ? '1' : '0' }, raw: blob }),
        importUrl: (url, dir, name) => req('/import-url', { method: 'POST', body: { url, dir, name } }),
        proxy: (url) => req('/proxy', { params: { url }, asBlob: true }),
        migrateLegacy: () => req('/migrate-legacy', { method: 'POST' }),
        info: () => fetch('/api/info').then((r) => r.json())
    };

    // ---------------- окна и сообщения ----------------
    const ui = {
        toast(msg, type) {
            const t = h('div', { class: 'toast' + (type === 'err' ? ' err' : ''), text: msg });
            document.getElementById('toasts').append(t); setTimeout(() => t.remove(), type === 'err' ? 6000 : 3000);
        },
        modal({ title, content, buttons = [], width = 520, onClose }) {
            const ov = h('div', { class: 'ov' });
            const close = () => { ov.remove(); document.removeEventListener('keydown', onKey, true); if (onClose) onClose(); };
            const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
            document.addEventListener('keydown', onKey, true);
            const mb = h('div', { class: 'mb' }, content);
            const m = { close, body: mb };
            const mf = h('div', { class: 'mf' }, buttons.map((b) => h('button', { class: 'btn ' + (b.cls || ''), text: b.text, onclick: () => b.run(m) })));
            const box = h('div', { class: 'modal', style: `width:${width}px` }, h('h2', {}, h('span', { text: title }), h('span', { class: 'x', text: '✕', onclick: close })), mb, buttons.length ? mf : null);
            m.el = box;
            ov.append(box); ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });
            document.getElementById('modal-root').append(ov);
            return m;
        },
        prompt(title, value = '', label = 'Название') {
            return new Promise((resolve) => {
                const inp = h('input', { value, type: 'text' });
                let done = false; const fin = (v) => { if (!done) { done = true; resolve(v); } };
                const m = ui.modal({ title, content: h('label', { class: 'field' }, label, inp), width: 420, onClose: () => fin(null),
                    buttons: [{ text: 'Отмена', cls: 'ghost', run: (mm) => { fin(null); mm.close(); } }, { text: 'ОК', run: (mm) => { fin(inp.value); mm.close(); } }] });
                inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { fin(inp.value); m.close(); } });
                setTimeout(() => { inp.focus(); inp.select(); }, 30);
            });
        },
        confirm(text, okText = 'ОК', danger = false) {
            return new Promise((resolve) => {
                let done = false; const fin = (v) => { if (!done) { done = true; resolve(v); } };
                ui.modal({ title: 'Подтверждение', content: h('div', { text }), width: 420, onClose: () => fin(false),
                    buttons: [{ text: 'Отмена', cls: 'ghost', run: (m) => { fin(false); m.close(); } }, { text: okText, cls: danger ? 'danger' : '', run: (m) => { fin(true); m.close(); } }] });
            });
        },
        // Выбор картинки из библиотеки -> '/media/...' или null
        pickImage(startPath = 'media/avatars') {
            return new Promise((resolve) => {
                const box = h('div', { style: 'height:62vh;width:min(860px,90vw)' }); let done = false;
                const fin = (v) => { if (!done) { done = true; resolve(v); } };
                const m = ui.modal({ title: 'Выбор картинки', content: box, width: 900, onClose: () => fin(null) });
                new LibraryBrowser(box, { api: '/api/library', filter: 'image', startPath, openOnClick: true, onOpen: (e) => { if (e.path.startsWith('media/')) { fin('/' + e.path); m.close(); } else ui.toast('Выбирайте картинки из папки media — только их видят игроки', 'err'); } });
            });
        },
        // Выбор персонажа из библиотеки -> { path, data } или null
        pickCharacter() {
            return new Promise((resolve) => {
                const box = h('div', { style: 'height:62vh;width:min(860px,90vw)' }); let done = false;
                const fin = (v) => { if (!done) { done = true; resolve(v); } };
                const m = ui.modal({ title: 'Выбор персонажа', content: box, width: 900, onClose: () => fin(null) });
                new LibraryBrowser(box, { api: '/api/library', filter: 'character', startPath: 'characters', openOnClick: true, onOpen: async (e) => {
                    try { const data = await api.file(e.path); fin({ path: e.path, data }); m.close(); } catch (err) { ui.toast(err.message, 'err'); }
                } });
            });
        },
        pickFile(accept = 'image/*') {
            return new Promise((resolve) => {
                const inp = h('input', { type: 'file', accept }); inp.onchange = () => resolve(inp.files[0] || null); inp.click();
            });
        }
    };

    // ---------------- навигация между экранами ----------------
    function show(name, params) {
        if (current && current.destroy) current.destroy();
        const root = document.getElementById('view'); root.innerHTML = '';
        current = new views[name](App, params || {});
        current.mount(root);
    }
    async function guardLeave() {
        if (current && current.isDirty && current.isDirty()) return ui.confirm('Есть несохранённые изменения. Выйти без сохранения?', 'Выйти', true);
        return true;
    }
    function openFile(entry) {
        if (entry.kind === 'map') show('map', { path: entry.path });
        else if (entry.kind === 'character') show('character', { path: entry.path });
        else if (entry.kind === 'image') showImage(entry);
        else showRaw(entry);
    }

    function showImage(entry) {
        const url = '/' + entry.path.split('/').map(encodeURIComponent).join('/');
        const inMedia = entry.path.startsWith('media/');
        ui.modal({ title: entry.name, width: 720,
            content: [h('img', { src: inMedia ? url : '/api/library/raw?path=' + encodeURIComponent(entry.path), style: 'max-width:100%;max-height:60vh;object-fit:contain;background:#000;border:1px solid rgba(255,255,255,.2)' }),
                h('div', { class: 'hint', text: inMedia ? 'Адрес для игры: /' + entry.path : 'Эта картинка вне папки media — игроки её не увидят.' })],
            buttons: [{ text: 'Закрыть', cls: 'ghost', run: (m) => m.close() }] });
    }
    async function showRaw(entry) {
        let text = '';
        try { const res = await fetch('/api/library/file?path=' + encodeURIComponent(entry.path)); text = res.ok ? JSON.stringify(await res.json(), null, 2) : await res.text(); } catch (e) { text = ''; }
        const ta = h('textarea', { class: 'json' }); ta.value = text;
        ui.modal({ title: entry.name + ' (JSON)', width: 760, content: [h('div', { class: 'hint', text: 'Редактор не знает, что это за файл. Можно поправить JSON вручную.' }), ta],
            buttons: [{ text: 'Закрыть', cls: 'ghost', run: (m) => m.close() }, { text: 'Сохранить', run: async (m) => { try { await api.saveJson(entry.path, JSON.parse(ta.value)); ui.toast('Сохранено'); m.close(); if (current && current.refresh) current.refresh(); } catch (e) { ui.toast('Ошибка JSON: ' + e.message, 'err'); } } }] });
    }

    function start() {
        window.addEventListener('beforeunload', (e) => { if (current && current.isDirty && current.isDirty()) { e.preventDefault(); e.returnValue = ''; } });
        show('browser');
    }
    function rememberBrowserPath(p) { lastBrowserPath = p; }
    return { api, ui, views, show, start, openFile, guardLeave, token, get current() { return current; }, get lastBrowserPath() { return lastBrowserPath; }, rememberBrowserPath };
})();

// ============================================================
//  ГЛАВНЫЙ ЭКРАН: библиотека
// ============================================================
App.views.browser = class BrowserView {
    constructor(app) { this.app = app; this.lb = null; }
    mount(root) {
        const { api, ui } = this.app;
        const wrap = h('div', { class: 'browser-wrap' });
        const btn = (text, cls, run) => h('button', { class: 'btn ' + (cls || ''), text, onclick: run });
        const bar = h('div', { class: 'bar' },
            btn('＋ Папка', 'ghost', () => this.newFolder()),
            btn('＋ Карта', '', () => this.newMap()),
            btn('＋ Персонаж', '', () => this.newCharacter()),
            h('span', { class: 'sep' }),
            btn('⇪ Картинки', 'ghost', () => this.uploadImages()),
            btn('🔗 Из ссылки', 'ghost', () => this.importFromUrl()),
            h('span', { class: 'grow' }),
            btn('🔧 Старые ссылки → в медиатеку', 'ghost small', () => this.migrateUrls()),
            btn('📥 Старые пресеты', 'ghost small', async () => { try { const r = await api.migrateLegacy(); ui.toast(r.imported ? `Перенесено пресетов: ${r.imported}` : 'Новых старых пресетов нет'); this.lb.refresh(); } catch (e) { ui.toast(e.message, 'err'); } }));
        root.append(bar, wrap);
        const actions = [
            { icon: '✎', title: 'Переименовать', run: (e) => this.rename(e) },
            { icon: '⧉', title: 'Дублировать', only: 'file', run: (e) => this.duplicate(e) },
            { icon: '🗑', title: 'Удалить (в корзину)', run: (e) => this.remove(e) }
        ];
        this.lb = new LibraryBrowser(wrap, { api: '/api/library', startPath: this.app.lastBrowserPath, actions,
            onOpen: (e) => this.app.openFile(e), onNavigate: (p) => this.app.rememberBrowserPath(p),
            onDropFiles: (files, path) => this.uploadFiles(files, path) });
        api.info().then((i) => { document.getElementById('top-info').textContent = 'Папка контента: ' + i.root; });
    }
    refresh() { this.lb.refresh(); }
    get path() { return this.lb.getPath(); }

    async newFolder() {
        const n = await this.app.ui.prompt('Новая папка', '', 'Название папки'); if (n == null) return;
        try { await this.app.api.mkdir(joinPath(this.path, cleanName(n, 'Новая папка'))); this.lb.refresh(); } catch (e) { this.app.ui.toast(e.message, 'err'); }
    }
    _targetDir(base) { const p = this.path; return p === base || p.startsWith(base + '/') ? p : base; }
    async newMap() {
        const { ui, api } = this.app;
        const name = h('input', { type: 'text', value: 'Новая карта' }), size = h('input', { type: 'number', value: 20, min: 5, max: 100 });
        ui.modal({ title: 'Новая карта', width: 420, content: [h('label', { class: 'field' }, 'Название', name), h('label', { class: 'field' }, 'Размер сетки (клеток в стороне, 5–100)', size)],
            buttons: [{ text: 'Отмена', cls: 'ghost', run: (mm) => mm.close() }, { text: 'Создать', run: async (mm) => {
                const n = Math.max(5, Math.min(100, parseInt(size.value) || 20)), title = cleanName(name.value, 'Новая карта');
                const data = { kind: 'map', name: title, size: n, grid: Array.from({ length: n }, () => Array(n).fill(1)), background: '', currentRound: 1, entities: [] };
                try { const path = joinPath(this._targetDir('maps'), title + '.json'); await api.saveJson(path, data, false); mm.close(); this.app.show('map', { path }); } catch (e) { ui.toast(e.message, 'err'); }
            } }] });
        setTimeout(() => name.select(), 30);
    }
    async newCharacter() {
        const { ui, api } = this.app;
        const n = await ui.prompt('Новый персонаж', '', 'Имя персонажа'); if (n == null) return;
        const title = cleanName(n, 'Персонаж');
        const data = { kind: 'character', name: title, avatarUrl: '', description: '', affiliation: 'enemy', maxHp: 50, maxConcentration: 0, mobility: 12, armor: 0, barrierArmor: 0, tankWithConcentration: false, presets: [] };
        try { const path = joinPath(this._targetDir('characters'), title + '.json'); await api.saveJson(path, data, false); this.app.show('character', { path }); } catch (e) { ui.toast(e.message, 'err'); }
    }
    _imgDir(p) { return p === 'media' || p.startsWith('media/') ? p : 'media/maps'; }
    async uploadFiles(files, path) {
        const { api, ui } = this.app; let ok = 0;
        for (const f of files) {
            if (!f.type.startsWith('image/')) { ui.toast(`«${f.name}» — не картинка`, 'err'); continue; }
            try { await api.upload(this._imgDir(path), f.name, f); ok++; } catch (e) { ui.toast(`${f.name}: ${e.message}`, 'err'); }
        }
        if (ok) { ui.toast(`Загружено: ${ok}`); this.lb.navigate(this._imgDir(path)); }
    }
    async uploadImages() { const inp = h('input', { type: 'file', accept: 'image/*', multiple: true }); inp.onchange = () => this.uploadFiles([...inp.files], this.path); inp.click(); }
    async importFromUrl() {
        const { api, ui } = this.app;
        const url = await ui.prompt('Скачать картинку по ссылке', '', 'Ссылка на картинку (http…)'); if (!url) return;
        try { const r = await api.importUrl(url.trim(), this._imgDir(this.path)); ui.toast('Скачано: ' + r.path); this.lb.navigate(dirOf(r.path)); } catch (e) { ui.toast(e.message, 'err'); }
    }
    async rename(entry) {
        const { api, ui } = this.app;
        const ext = entry.type === 'dir' ? '' : (entry.name.match(/\.[^.]+$/) || [''])[0];
        const n = await ui.prompt('Переименовать', entry.name.slice(0, entry.name.length - ext.length)); if (n == null) return;
        try { await api.rename(entry.path, joinPath(dirOf(entry.path), cleanName(n) + ext)); this.lb.refresh(); } catch (e) { ui.toast(e.message, 'err'); }
    }
    async duplicate(entry) {
        const { api, ui } = this.app;
        try {
            if (entry.kind === 'image') { ui.toast('Картинки дублировать не нужно', 'err'); return; }
            const data = await api.file(entry.path); const base = entry.name.replace(/\.json$/i, '');
            for (let i = 1; i < 100; i++) { const p = joinPath(dirOf(entry.path), `${base} (копия${i > 1 ? ' ' + i : ''}).json`); try { await api.saveJson(p, data, false); break; } catch (e) { if (!/уже есть/.test(e.message)) throw e; } }
            this.lb.refresh();
        } catch (e) { ui.toast(e.message, 'err'); }
    }
    async remove(entry) {
        const { api, ui } = this.app;
        if (!(await ui.confirm(`Удалить «${entry.name}»? Файл уйдёт в скрытую папку content/.trash — его можно достать вручную.`, 'Удалить', true))) return;
        try { await api.del(entry.path); this.lb.refresh(); } catch (e) { ui.toast(e.message, 'err'); }
    }

    // ---------- массовый перенос картинок со ссылок в медиатеку ----------
    async migrateUrls() {
        const { api, ui } = this.app;
        const logEl = h('div', { class: 'log' });
        const log = (s) => { logEl.textContent += s + '\n'; logEl.scrollTop = logEl.scrollHeight; };
        let running = false, stop = false;
        ui.modal({ title: 'Перенос картинок со ссылок в медиатеку', width: 720, onClose: () => { stop = true; this.lb.refresh(); },
            content: [h('div', { class: 'hint', text: 'Редактор найдёт аватарки и фоны, заданные ссылками (http…), скачает их, подгонит аватарки в квадрат 256×256 и подставит локальные адреса. Мёртвые ссылки останутся как есть, их можно будет заменить вручную.' }), logEl],
            buttons: [{ text: 'Закрыть', cls: 'ghost', run: (mm) => mm.close() }, { text: 'Начать', cls: 'go', run: async () => { if (running) return; running = true; await run(); running = false; } }] });
        const isUrl = (s) => typeof s === 'string' && /^https?:\/\//i.test(s);
        const walk = async (path, out) => { const l = await api.list(path); l.files.forEach((f) => out.push(f)); for (const d of l.dirs) await walk(d.path, out); };
        const avatarFor = async (url, label) => {
            const blob = await api.proxy(url); const img = await ImageTools.loadImage(ImageTools.blobURL(blob));
            const out = await ImageTools.centerCropBlob(img);
            const r = await api.upload('media/avatars', cleanName(label, 'avatar') + '.webp', out); return '/' + r.path;
        };
        const run = async () => {
            const files = []; await walk('', files);
            const targets = files.filter((f) => f.kind === 'character' || f.kind === 'map');
            log(`Файлов для проверки: ${targets.length}`); let fixed = 0, failed = 0; const cache = new Map();
            for (const f of targets) {
                if (stop) return;
                let data; try { data = await api.file(f.path); } catch (e) { log(`✗ ${f.path}: ${e.message}`); continue; }
                let changed = false;
                const fixAvatar = async (obj, label) => {
                    if (!isUrl(obj.avatarUrl)) return;
                    const url = obj.avatarUrl;
                    try { if (!cache.has(url)) cache.set(url, await avatarFor(url, label)); obj.avatarUrl = cache.get(url); changed = true; log(`✓ аватар «${label}»`); }
                    catch (e) { failed++; log(`✗ аватар «${label}»: ${e.message} (${url.slice(0, 60)})`); }
                };
                if (f.kind === 'character') await fixAvatar(data, data.name || baseOf(f.path));
                else {
                    for (const e of (data.entities || [])) await fixAvatar(e, e.name || 'фишка');
                    if (isUrl(data.background)) {
                        try { const r = await api.importUrl(data.background, 'media/maps', baseOf(f.path)); data.background = '/' + r.path; changed = true; log(`✓ фон карты «${baseOf(f.path)}»`); }
                        catch (e) { failed++; log(`✗ фон «${baseOf(f.path)}»: ${e.message}`); }
                    }
                }
                if (changed) { try { await api.saveJson(f.path, data); fixed++; } catch (e) { log(`✗ запись ${f.path}: ${e.message}`); } }
            }
            log(`\nГотово. Исправлено файлов: ${fixed}. Не удалось скачать: ${failed}.`);
        };
    }
};
