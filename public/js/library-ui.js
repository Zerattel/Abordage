// ============================================================
//  БИБЛИОТЕКА В ИГРЕ (только Рассказчик)
//  Окно с тем же меню, что и в редакторе: карты, персонажи, картинки.
//    📚 БИБЛИОТЕКА        - загрузить карту на стол / расставить персонажа / поставить фон
//    🖼 ФОН               - выбрать фон из картинок библиотеки
//    💾 В БИБЛИОТЕКУ      - сохранить текущую карту (с фишками и раундом) в content/maps/Сохранения
//    досье фишки          - выбор аватара из библиотеки (ссылки больше не нужны)
//  Скрипт подключается ДО основного, поэтому к переменным app.html обращаемся только внутри функций.
// ============================================================
(function () {
    const CSS = `
    .lui-ov { position: fixed; inset: 0; z-index: 400; background: rgba(0,0,0,0.82); display: flex; align-items: center; justify-content: center; padding: 14px; font-family: 'Exo 2', 'Segoe UI', Arial, sans-serif; }
    .lui-box { background: #0b0b0b; color: #fff; border: 1px solid #fff; display: flex; flex-direction: column; max-width: 100%; max-height: 100%;
        clip-path: polygon(0 0, calc(100% - 18px) 0, 100% 18px, 100% 100%, 0 100%); }
    .lui-head { display: flex; justify-content: space-between; align-items: center; gap: 16px; padding: 11px 16px; border-bottom: 1px solid #fff; font-size: 13px; letter-spacing: 2px; text-transform: uppercase; font-weight: 700;
        background: repeating-linear-gradient(45deg, transparent 0 10px, rgba(255,255,255,0.08) 10px 20px); }
    .lui-x { cursor: pointer; opacity: 0.75; padding: 0 4px; }
    .lui-body { padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; min-height: 0; overflow: auto; }
    .lui-foot { display: flex; gap: 10px; justify-content: flex-end; padding: 10px 16px; border-top: 1px solid rgba(255,255,255,0.2); flex-wrap: wrap; }
    .lui-btn { background: #fff; color: #000; border: 0; padding: 8px 14px; font: inherit; font-weight: 700; font-size: 12px; letter-spacing: 0.5px; text-transform: uppercase; cursor: pointer;
        clip-path: polygon(0 0, calc(100% - 8px) 0, 100% 8px, 100% 100%, 8px 100%, 0 calc(100% - 8px)); }
    .lui-btn.ghost { background: rgba(255,255,255,0.14); color: #fff; }
    .lui-btn.danger { background: #8c1e1e; color: #fff; }
    .lui-inp { background: #000; color: #fff; border: 1px solid rgba(255,255,255,0.5); padding: 8px; font: inherit; font-size: 14px; width: 100%; }
    .lui-lbl { font-size: 12px; color: rgba(255,255,255,0.65); text-transform: uppercase; letter-spacing: 0.5px; }
    .lui-lib { width: min(980px, 94vw); height: min(72vh, 640px); }
    @media (max-width: 720px) { .lui-ov { padding: 0; } .lui-box { width: 100%; height: 100%; clip-path: none; } .lui-lib { width: 100%; height: 100%; } }`;
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);

    const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
    const encPath = (p) => String(p).split('/').map(encodeURIComponent).join('/');

    // Окно: возвращает { close, body }
    function dialog(title, body, { footer = [], onClose, cls = '' } = {}) {
        const ov = el('div', 'lui-ov');
        let closed = false;
        const close = () => { if (closed) return; closed = true; ov.remove(); document.removeEventListener('keydown', onKey, true); if (onClose) onClose(); };
        const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
        document.addEventListener('keydown', onKey, true);
        const x = el('span', 'lui-x', '✕'); x.onclick = close;
        const head = el('div', 'lui-head'); head.append(el('span', '', title), x);
        const bodyEl = el('div', 'lui-body ' + cls); bodyEl.append(body);
        const box = el('div', 'lui-box'); box.append(head, bodyEl);
        if (footer.length) { const f = el('div', 'lui-foot'); footer.forEach((b) => { const btn = el('button', 'lui-btn ' + (b.cls || ''), b.text); btn.onclick = () => b.run(api); f.append(btn); }); box.append(f); }
        ov.append(box); ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });
        document.body.append(ov);
        const api = { close, body: bodyEl, box };
        return api;
    }

    window.askText = (title, def = '', label = 'Название') => new Promise((resolve) => {
        const inp = el('input', 'lui-inp'); inp.value = def;
        const wrap = el('div'); wrap.append(el('div', 'lui-lbl', label), inp);
        let done = false; const fin = (v) => { if (!done) { done = true; resolve(v); } };
        const d = dialog(title, wrap, { onClose: () => fin(null), footer: [
            { text: 'Отмена', cls: 'ghost', run: (a) => { fin(null); a.close(); } },
            { text: 'ОК', run: (a) => { fin(inp.value.trim() || null); a.close(); } }] });
        inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { fin(inp.value.trim() || null); d.close(); } });
        setTimeout(() => { inp.focus(); inp.select(); }, 30);
    });
    window.askConfirm = (text, okText = 'ОК', danger = false) => new Promise((resolve) => {
        let done = false; const fin = (v) => { if (!done) { done = true; resolve(v); } };
        dialog('Подтверждение', el('div', '', text), { onClose: () => fin(false), footer: [
            { text: 'Отмена', cls: 'ghost', run: (a) => { fin(false); a.close(); } },
            { text: okText, cls: danger ? 'danger' : '', run: (a) => { fin(true); a.close(); } }] });
    });

    // Выбор картинки из библиотеки -> '/media/...' или null
    window.pickLibraryImage = (startPath = 'media/avatars', title = 'Выбор картинки') => new Promise((resolve) => {
        const box = el('div'); box.style.cssText = 'height:100%;min-height:0;flex:1';
        let done = false; const fin = (v) => { if (!done) { done = true; resolve(v); } };
        const d = dialog(title, box, { cls: 'lui-lib', onClose: () => fin(null) });
        d.body.style.padding = '0'; d.body.style.overflow = 'hidden'; d.body.style.flex = '1 1 auto';
        new LibraryBrowser(box, { api: '/api/library', filter: 'image', startPath, openOnClick: true,
            onOpen: (e) => { if (e.path.startsWith('media/')) { fin('/' + e.path); d.close(); } } });
    });

    window.openLibrary = () => {
        const box = el('div'); box.style.cssText = 'height:100%;min-height:0;flex:1';
        const d = dialog('Библиотека', box, { cls: 'lui-lib' });
        d.body.style.padding = '0'; d.body.style.overflow = 'hidden'; d.body.style.flex = '1 1 auto';
        new LibraryBrowser(box, { api: '/api/library', startPath: '', openOnClick: true, onOpen: async (e) => {
            const nm = e.name.replace(/\.[^.]+$/, '');
            if (e.kind === 'map') {
                if (await askConfirm(`Загрузить карту «${nm}»? Текущая карта и все фишки на столе будут заменены.`, 'Загрузить', true)) { socket.emit('load_map_from_library', { path: e.path }); d.close(); }
            } else if (e.kind === 'character') {
                try {
                    const res = await fetch('/api/library/file?path=' + encodeURIComponent(e.path)); const obj = await res.json();
                    if (!res.ok) throw new Error(obj.error || 'ошибка');
                    pendingPreset = obj; isSpawning = true; d.close();
                    addLog(`Кликните по сетке, чтобы разместить «${obj.name}».`, true);
                } catch (err) { addLog('Не удалось открыть персонажа: ' + err.message, false); }
            } else if (e.kind === 'image' && e.path.startsWith('media/')) {
                if (await askConfirm(`Поставить «${nm}» фоном карты?`, 'Поставить')) { socket.emit('update_background', { url: '/' + e.path }); d.close(); }
            } else if (e.kind === 'broken') addLog('Файл повреждён и не читается.', false);
        } });
    };

    window.pickBackground = async () => { const u = await pickLibraryImage('media/maps', 'Фон карты'); if (u) socket.emit('update_background', { url: u }); };
    window.clearBackground = () => socket.emit('update_background', { url: '' });

    window.saveMapToLibrary = async () => {
        const name = await askText('Сохранить карту в библиотеку', 'Сохранение ' + new Date().toISOString().slice(0, 10), 'Название сохранения');
        if (name) socket.emit('save_map_to_library', { name });
    };

    // Ответы сервера на сохранение/загрузку
    window.onLibraryResult = async (r) => {
        if (r.exists) {
            if (await askConfirm(`Сохранение «${r.name}» уже есть. Перезаписать?`, 'Перезаписать', true)) socket.emit('save_map_to_library', { name: r.name, overwrite: true });
            return;
        }
        addLog(r.message || (r.ok ? 'Готово.' : 'Ошибка.'), !!r.ok);
    };

    // Аватар в досье фишки
    window.chooseCardAvatar = async () => {
        const u = await pickLibraryImage('media/avatars', 'Аватар фишки');
        if (!u) return;
        document.getElementById('cc-avatar').value = u;
        const p = document.getElementById('cc-avatar-preview'); if (p) p.src = u;
    };
    window.clearCardAvatar = () => {
        document.getElementById('cc-avatar').value = '';
        const p = document.getElementById('cc-avatar-preview'); if (p) p.src = DEFAULT_AVATAR;
    };
})();
