// editor/server.js
// ============================================================
//  РЕДАКТОР КАРТ И ПЕРСОНАЖЕЙ - отдельная программа, игровой сервер ей не нужен.
//  Запуск: двойной клик по editor.bat  (или:  npm run editor)
//  Открывается на http://localhost:3100 и работает ТОЛЬКО на этом компьютере.
// ============================================================
const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { exec } = require('child_process');
const lib = require('../server/library');

const PORT = Number(process.env.EDITOR_PORT || 3100);
const HOST = '127.0.0.1'; // слушаем только свой компьютер: из сети и через ngrok редактор недоступен
const TOKEN = crypto.randomBytes(24).toString('hex'); // новый при каждом запуске

lib.ensureLibrary();

// Первый запуск: переносим старые пресеты из папки presets/ в content/characters
try {
    const chars = fs.readdirSync(path.join(lib.ROOT, 'characters')).filter((f) => f.endsWith('.json'));
    if (!chars.length) {
        const n = lib.migrateLegacyPresets();
        if (n) console.log(`[РЕДАКТОР] Перенесено старых пресетов в content/characters: ${n}`);
    }
} catch (e) { /* не критично */ }

const app = express();
app.disable('x-powered-by');

// 1) Только обращения по адресу localhost / 127.0.0.1 (защита от DNS-rebinding)
app.use((req, res, next) => {
    const host = String(req.headers.host || '').toLowerCase();
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return res.status(403).send('Forbidden');
    next();
});

// 2) Любые изменения (и скачивание по ссылке) - только со страницы редактора: нужен токен
app.use('/api', (req, res, next) => {
    const needsToken = req.method !== 'GET' || req.path === '/library/proxy';
    if (needsToken) {
        if (req.headers['x-editor-token'] !== TOKEN) return res.status(403).json({ error: 'Нет токена редактора. Обновите страницу (F5).' });
        const origin = req.headers.origin;
        if (origin && origin !== `http://${req.headers.host}`) return res.status(403).json({ error: 'Чужой источник запроса' });
    }
    next();
});

app.get('/api/info', (req, res) => {
    let legacy = 0;
    try { legacy = fs.readdirSync(path.join(__dirname, '..', 'presets')).filter((f) => f.endsWith('.json')).length; } catch (e) { /* нет папки */ }
    res.json({ root: lib.ROOT, legacy });
});
app.use('/api/library', lib.createRouter({ write: true }));

// Страница редактора с подставленным токеном
const indexHtml = fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8');
app.get(['/', '/index.html'], (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.type('html').send(indexHtml.replace('__EDITOR_TOKEN__', TOKEN));
});
app.use('/shared', express.static(path.join(__dirname, '..', 'public', 'js')));
app.use('/fonts', express.static(path.join(__dirname, '..', 'public', 'fonts')));
app.use('/img', express.static(path.join(__dirname, '..', 'public', 'img')));
app.use('/media', express.static(lib.MEDIA_DIR, { maxAge: '5m' }));
app.use(express.static(path.join(__dirname, 'public'), { index: false }));

const server = app.listen(PORT, HOST, () => {
    const url = `http://localhost:${PORT}`;
    console.log(`\n[РЕДАКТОР] Запущен: ${url}`);
    console.log(`[РЕДАКТОР] Папка контента: ${lib.ROOT}`);
    console.log('[РЕДАКТОР] Закрыть редактор: Ctrl+C в этом окне.\n');
    if (!process.argv.includes('--no-open') && !process.env.EDITOR_NO_OPEN) {
        const cmd = process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
        exec(cmd, () => {});
    }
});
server.on('error', (e) => {
    if (e.code === 'EADDRINUSE') console.error(`\n[РЕДАКТОР] Порт ${PORT} занят. Возможно, редактор уже запущен (откройте http://localhost:${PORT}).\n`);
    else console.error(e);
    process.exit(1);
});
