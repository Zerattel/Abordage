// ============================================================
//  БРАУЗЕР БИБЛИОТЕКИ - одно и то же меню и в редакторе, и в игре у Рассказчика.
//  Слева дерево папок, справа карточки с превью: миниатюры карт, аватары персонажей, картинки.
//
//    const lb = new LibraryBrowser(контейнер, {
//        api: '/api/library',            // адрес API библиотеки
//        headers: () => ({}),            // доп. заголовки
//        filter: 'all',                  // 'all' | 'map' | 'character' | 'image'
//        startPath: '',                  // с какой папки начать
//        openOnClick: false,             // true: открывать по одному клику (удобно на телефоне и в окне выбора)
//        actions: [{ icon, title, run(entry), only }],  // кнопки на карточке (переименовать, удалить и т.п.)
//        onOpen(entry) {}, onNavigate(path) {}, onDropFiles(files, path) {}
//    });
// ============================================================
(function (global) {
    'use strict';

    // Цвета клеток - как в игре (чтобы миниатюры и редактор выглядели так же, как стол)
    function drawTerrainCell(ctx, v, cx, cy, s) {
        if (v === 0) { ctx.fillStyle = 'rgba(20, 20, 20, 0.8)'; ctx.fillRect(cx, cy, s, s); }
        else if (v === 2) {
            ctx.fillStyle = 'rgba(255, 255, 255, 0.4)'; ctx.fillRect(cx, cy, s, s);
            ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + s, cy + s); ctx.strokeStyle = 'rgba(0, 0, 0, 0.5)'; ctx.stroke();
        } else if (v === 3) { ctx.fillStyle = 'rgba(150, 150, 150, 0.5)'; ctx.fillRect(cx, cy + s / 2, s, s / 2); }
        else if (v === 4) {
            ctx.fillStyle = 'rgba(100, 100, 100, 0.7)'; ctx.fillRect(cx, cy, s, s);
            ctx.clearRect(cx + s * 0.125, cy + s / 2 - s * 0.05, s * 0.75, s * 0.1);
        } else if (v === 5) { ctx.fillStyle = 'rgba(0, 255, 255, 0.1)'; ctx.fillRect(cx, cy, s, s); }
    }
    const TERRAIN = [
        { v: 1, name: 'Поле (стереть)', key: '1' }, { v: 0, name: 'Пустота', key: '2' }, { v: 2, name: 'Стена', key: '3' },
        { v: 3, name: 'Укрытие', key: '4' }, { v: 4, name: 'Амбразура', key: '5' }, { v: 5, name: 'Стекло', key: '6' }
    ];
    const TEAM_COLOR = { player: '#00ff66', enemy: '#ff4444', neutral: '#ffee00', p: '#00ff66', e: '#ff4444', n: '#ffee00' };
    const DEFAULT_AVATAR = '/img/default-avatar.svg';

    const CSS = `
    .lb { display: flex; height: 100%; min-height: 0; font-family: 'Exo 2', 'Segoe UI', Arial, sans-serif; color: #fff; background: #070707; position: relative; }
    .lb * { box-sizing: border-box; }
    .lb-side { width: 230px; flex: none; border-right: 1px solid rgba(255,255,255,0.2); overflow: auto; padding: 10px 0; background: rgba(255,255,255,0.02); }
    .lb-side-title { font-size: 11px; letter-spacing: 2px; text-transform: uppercase; color: rgba(255,255,255,0.45); padding: 0 14px 8px; }
    .lb-node { user-select: none; }
    .lb-row { display: flex; align-items: center; gap: 6px; padding: 5px 10px 5px 0; cursor: pointer; font-size: 14px; border-left: 3px solid transparent; white-space: nowrap; }
    .lb-row:hover { background: rgba(255,255,255,0.08); }
    .lb-row.cur { background: rgba(255,255,255,0.13); border-left-color: #ffee00; }
    .lb-tgl { width: 16px; text-align: center; color: rgba(255,255,255,0.5); font-size: 10px; flex: none; }
    .lb-kids { margin-left: 14px; }
    .lb-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; }
    .lb-bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 10px 14px; border-bottom: 1px solid rgba(255,255,255,0.15); }
    .lb-crumbs { display: flex; flex-wrap: wrap; align-items: center; gap: 2px; font-size: 14px; flex: 1 1 200px; min-width: 0; }
    .lb-crumb { cursor: pointer; padding: 3px 6px; color: rgba(255,255,255,0.75); }
    .lb-crumb:hover { color: #fff; background: rgba(255,255,255,0.1); }
    .lb-crumb:last-child { color: #ffee00; font-weight: 700; cursor: default; background: none; }
    .lb-sep { color: rgba(255,255,255,0.3); }
    .lb-search { background: #000; color: #fff; border: 1px solid rgba(255,255,255,0.35); padding: 6px 8px; font: inherit; font-size: 13px; width: 160px; }
    .lb-chips { display: flex; gap: 4px; }
    .lb-chip { background: transparent; color: rgba(255,255,255,0.7); border: 1px solid rgba(255,255,255,0.3); padding: 5px 9px; font: inherit; font-size: 12px; cursor: pointer; }
    .lb-chip.on { background: #fff; color: #000; border-color: #fff; font-weight: 700; }
    .lb-sidebtn { display: none; background: transparent; color: #fff; border: 1px solid rgba(255,255,255,0.3); padding: 5px 9px; font-size: 14px; cursor: pointer; }
    .lb-grid { flex: 1 1 auto; overflow: auto; padding: 14px; display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 12px; align-content: start; }
    .lb-card { position: relative; background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.2); padding: 8px; cursor: pointer; display: flex; flex-direction: column; align-items: center; gap: 6px;
        clip-path: polygon(0 0, calc(100% - 12px) 0, 100% 12px, 100% 100%, 0 100%); transition: background 0.12s; }
    .lb-card:hover { background: rgba(255,255,255,0.12); }
    .lb-card.sel { border-color: #ffee00; background: rgba(255,238,0,0.1); }
    .lb-thumb { width: 100%; aspect-ratio: 1 / 1; display: flex; align-items: center; justify-content: center; background: #000; border: 1px solid rgba(255,255,255,0.12); overflow: hidden; }
    .lb-thumb canvas, .lb-thumb img { max-width: 100%; max-height: 100%; display: block; }
    .lb-thumb img.avatar { width: 100%; height: 100%; object-fit: cover; }
    .lb-icon { font-size: 46px; opacity: 0.8; }
    .lb-name { font-size: 13px; font-weight: 600; text-align: center; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .lb-sub { font-size: 11px; color: rgba(255,255,255,0.55); text-align: center; }
    .lb-sub.bad { color: #ff6666; }
    .lb-acts { position: absolute; top: 4px; right: 14px; display: none; gap: 3px; }
    .lb-card:hover .lb-acts, .lb-card.sel .lb-acts { display: flex; }
    .lb-act { background: rgba(0,0,0,0.85); color: #fff; border: 1px solid rgba(255,255,255,0.4); width: 26px; height: 26px; cursor: pointer; font-size: 13px; padding: 0; line-height: 1; }
    .lb-act:hover { background: #fff; color: #000; }
    .lb-empty { padding: 40px 20px; text-align: center; color: rgba(255,255,255,0.45); font-size: 14px; }
    .lb-error { margin: 10px 14px; padding: 8px 10px; border: 1px solid #ff5555; color: #ff8888; font-size: 13px; }
    .lb.drop .lb-grid { outline: 2px dashed #ffee00; outline-offset: -8px; }
    @media (max-width: 720px) {
        .lb-side { position: absolute; z-index: 5; top: 0; bottom: 0; left: 0; background: #0b0b0b; transform: translateX(-100%); transition: transform 0.2s; }
        .lb.side-open .lb-side { transform: none; }
        .lb-sidebtn { display: block; }
        .lb-search { width: 100%; }
        .lb-grid { grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 8px; padding: 8px; }
        .lb-acts { display: flex; }
    }`;

    function injectStyles() {
        if (document.getElementById('lb-styles')) return;
        const st = document.createElement('style'); st.id = 'lb-styles'; st.textContent = CSS; document.head.appendChild(st);
    }
    const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
    const encPath = (p) => String(p).split('/').map(encodeURIComponent).join('/');

    class LibraryBrowser {
        constructor(container, opts = {}) {
            injectStyles();
            this.opts = Object.assign({ api: '/api/library', headers: () => ({}), filter: 'all', startPath: '', openOnClick: false, actions: [] }, opts);
            this.container = container;
            this.path = this.opts.startPath || '';
            this.filter = this.opts.filter || 'all';
            this.lockedFilter = this.opts.filter && this.opts.filter !== 'all';
            this.selected = null; this.data = null; this.expanded = new Set(['']); this.tree = null; this.query = '';
            this._build();
            this.refresh();
        }

        _build() {
            const root = this.root = el('div', 'lb');
            this.side = el('aside', 'lb-side'); this.side.appendChild(el('div', 'lb-side-title', 'Библиотека'));
            this.treeEl = el('div', 'lb-tree'); this.side.appendChild(this.treeEl);
            const main = el('section', 'lb-main');
            const bar = el('div', 'lb-bar');
            this.sideBtn = el('button', 'lb-sidebtn', '📁'); this.sideBtn.title = 'Папки';
            this.sideBtn.onclick = () => root.classList.toggle('side-open');
            this.crumbs = el('div', 'lb-crumbs');
            this.search = el('input', 'lb-search'); this.search.placeholder = 'Поиск…';
            this.search.oninput = () => { this.query = this.search.value.trim().toLowerCase(); this._renderGrid(); };
            bar.append(this.sideBtn, this.crumbs, this.search);
            if (!this.lockedFilter) {
                const chips = el('div', 'lb-chips'); this.chips = {};
                [['all', 'Все'], ['map', 'Карты'], ['character', 'Персонажи'], ['image', 'Картинки']].forEach(([k, t]) => {
                    const c = el('button', 'lb-chip' + (k === this.filter ? ' on' : ''), t);
                    c.onclick = () => { this.filter = k; Object.entries(this.chips).forEach(([kk, cc]) => cc.classList.toggle('on', kk === k)); this._renderGrid(); };
                    this.chips[k] = c; chips.appendChild(c);
                });
                bar.appendChild(chips);
            }
            this.errEl = el('div', 'lb-error'); this.errEl.style.display = 'none';
            this.grid = el('div', 'lb-grid');
            main.append(bar, this.errEl, this.grid);
            root.append(this.side, main);
            this.container.innerHTML = ''; this.container.appendChild(root);
            if (this.opts.onDropFiles) {
                ['dragenter', 'dragover'].forEach((ev) => root.addEventListener(ev, (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { e.preventDefault(); root.classList.add('drop'); } }));
                root.addEventListener('dragleave', (e) => { if (e.target === root || !root.contains(e.relatedTarget)) root.classList.remove('drop'); });
                root.addEventListener('drop', (e) => { e.preventDefault(); root.classList.remove('drop'); if (e.dataTransfer.files.length) this.opts.onDropFiles([...e.dataTransfer.files], this.path); });
            }
        }

        async _get(route, params) {
            const qs = new URLSearchParams(params || {}).toString();
            const res = await fetch(this.opts.api + route + (qs ? '?' + qs : ''), { headers: this.opts.headers(), credentials: 'same-origin' });
            let body = null; try { body = await res.json(); } catch (e) { /* не JSON */ }
            if (!res.ok) throw new Error((body && body.error) || ('Ошибка ' + res.status));
            return body;
        }
        _showError(msg) { this.errEl.textContent = msg || ''; this.errEl.style.display = msg ? 'block' : 'none'; }

        getPath() { return this.path; }
        getFiles() { return this.data ? this.data.files : []; }

        async refresh() {
            try {
                this._showError('');
                const [tree, list] = await Promise.all([this._get('/tree'), this._get('/list', { path: this.path })]);
                this.tree = tree; this.data = list;
            } catch (e) {
                // Папку могли удалить - откатываемся к корню
                if (this.path) { this.path = ''; return this.refresh(); }
                this._showError(e.message); this.data = { path: '', dirs: [], files: [] };
            }
            this._renderTree(); this._renderCrumbs(); this._renderGrid();
        }

        async navigate(p) {
            this.path = p || ''; this.selected = null;
            for (let i = 0, parts = this.path.split('/'), acc = ''; i < parts.length; i++) { acc = acc ? acc + '/' + parts[i] : parts[i]; if (acc) this.expanded.add(acc); }
            await this.refresh();
            this.root.classList.remove('side-open');
            if (this.opts.onNavigate) this.opts.onNavigate(this.path);
        }

        _renderTree() {
            this.treeEl.innerHTML = '';
            const draw = (node, parent) => {
                const wrap = el('div', 'lb-node');
                const row = el('div', 'lb-row' + (node.path === this.path ? ' cur' : ''));
                const hasKids = node.children && node.children.length;
                const tgl = el('span', 'lb-tgl', hasKids ? (this.expanded.has(node.path) ? '▼' : '▶') : '');
                tgl.onclick = (e) => { e.stopPropagation(); if (this.expanded.has(node.path)) this.expanded.delete(node.path); else this.expanded.add(node.path); this._renderTree(); };
                row.append(tgl, el('span', '', (node.path ? '📁 ' : '📚 ') + node.name));
                row.onclick = () => this.navigate(node.path);
                wrap.appendChild(row);
                if (hasKids && this.expanded.has(node.path)) {
                    const kids = el('div', 'lb-kids'); node.children.forEach((c) => draw(c, kids)); wrap.appendChild(kids);
                }
                parent.appendChild(wrap);
            };
            if (this.tree) draw(this.tree, this.treeEl);
        }

        _renderCrumbs() {
            this.crumbs.innerHTML = '';
            const parts = this.path ? this.path.split('/') : [];
            const mk = (label, p, last) => { const c = el('span', 'lb-crumb', label); if (!last) c.onclick = () => this.navigate(p); this.crumbs.appendChild(c); };
            mk('Библиотека', '', parts.length === 0);
            parts.forEach((part, i) => { this.crumbs.appendChild(el('span', 'lb-sep', '›')); mk(part, parts.slice(0, i + 1).join('/'), i === parts.length - 1); });
        }

        _visible(f) {
            if (this.filter !== 'all' && f.kind !== this.filter) return false;
            return !this.query || f.name.toLowerCase().includes(this.query);
        }

        _renderGrid() {
            this.grid.innerHTML = '';
            if (!this.data) return;
            const q = this.query;
            const dirs = this.data.dirs.filter((d) => !q || d.name.toLowerCase().includes(q));
            const files = this.data.files.filter((f) => this._visible(f));
            dirs.forEach((d) => this.grid.appendChild(this._card({ type: 'dir', name: d.name, path: d.path, sub: d.count + ' эл.' }, '📁')));
            files.forEach((f) => this.grid.appendChild(this._fileCard(f)));
            if (!dirs.length && !files.length) {
                const e = el('div', 'lb-empty', this.data.files.length || this.data.dirs.length ? 'Ничего не найдено по текущему фильтру.' : 'Папка пуста.');
                e.style.gridColumn = '1 / -1'; this.grid.appendChild(e);
            }
        }

        _imgSrc(entry) {
            const v = entry.mtime ? '?v=' + Math.round(entry.mtime) : '';
            if (entry.path.startsWith('media/')) return '/' + encPath(entry.path) + v;
            return this.opts.api + '/raw?path=' + encodeURIComponent(entry.path) + (entry.mtime ? '&v=' + Math.round(entry.mtime) : '');
        }

        _card(entry, icon) {
            const card = el('div', 'lb-card');
            const th = el('div', 'lb-thumb'); th.appendChild(el('div', 'lb-icon', icon || '📄'));
            card.append(th, this._nameEl(entry.name), el('div', 'lb-sub' + (entry.bad ? ' bad' : ''), entry.sub || ''));
            this._wire(card, entry);
            return card;
        }
        _nameEl(name) { const n = el('div', 'lb-name', name.replace(/\.(json|png|jpe?g|webp|gif)$/i, '')); n.title = name; return n; }

        _wire(card, entry) {
            card.onclick = (e) => {
                if (e.target.closest('.lb-act')) return;
                this.selected = entry;
                this.grid.querySelectorAll('.lb-card.sel').forEach((c) => c.classList.remove('sel')); card.classList.add('sel');
                if (this.opts.openOnClick || entry.type === 'dir') this._open(entry);
            };
            card.ondblclick = (e) => { if (!e.target.closest('.lb-act')) this._open(entry); };
            const acts = (this.opts.actions || []).filter((a) => !a.only || a.only === entry.type);
            if (acts.length) {
                const box = el('div', 'lb-acts');
                acts.forEach((a) => { const b = el('button', 'lb-act', a.icon); b.title = a.title; b.onclick = (e) => { e.stopPropagation(); a.run(entry); }; box.appendChild(b); });
                card.appendChild(box);
            }
        }
        _open(entry) { if (entry.type === 'dir') this.navigate(entry.path); else if (this.opts.onOpen) this.opts.onOpen(entry); }

        _fileCard(f) {
            const entry = Object.assign({ type: 'file' }, f);
            const card = el('div', 'lb-card');
            const th = el('div', 'lb-thumb'); let sub = '';
            if (f.kind === 'map' && f.map) {
                const n = Math.max(f.map.rows.length, ...f.map.rows.map((r) => r.length), 1), S = 120, s = S / n;
                const cv = document.createElement('canvas'); cv.width = S; cv.height = S; const g = cv.getContext('2d');
                g.fillStyle = '#0d0d0d'; g.fillRect(0, 0, S, S);
                f.map.rows.forEach((row, y) => [...row].forEach((ch, x) => drawTerrainCell(g, +ch, x * s, y * s, s)));
                f.map.ents.forEach(([x, y, a]) => { g.fillStyle = TEAM_COLOR[a] || '#ff4444'; g.beginPath(); g.arc((x + 0.5) * s, (y + 0.5) * s, Math.max(2, s * 0.38), 0, 6.283); g.fill(); });
                th.appendChild(cv);
                sub = `${f.map.size}×${f.map.size} · раунд ${f.map.round} · ${f.map.ents.length} фиш.`;
            } else if (f.kind === 'character' && f.character) {
                const img = el('img', 'avatar'); img.loading = 'lazy'; img.alt = '';
                img.src = f.character.avatarUrl || DEFAULT_AVATAR; img.onerror = () => { img.onerror = null; img.src = DEFAULT_AVATAR; };
                th.style.borderColor = TEAM_COLOR[f.character.affiliation] || '#fff'; th.style.borderWidth = '2px';
                th.appendChild(img);
                sub = `УЕЗ ${f.character.maxHp} · УЕ ${f.character.mobility}`;
            } else if (f.kind === 'image') {
                const img = el('img'); img.loading = 'lazy'; img.alt = ''; img.src = this._imgSrc(f); th.appendChild(img);
                sub = (f.size / 1024 < 1024 ? Math.round(f.size / 1024) + ' КБ' : (f.size / 1048576).toFixed(1) + ' МБ');
            } else {
                th.appendChild(el('div', 'lb-icon', f.kind === 'broken' ? '⚠️' : '📄'));
                sub = f.kind === 'broken' ? 'повреждён' : 'JSON';
            }
            card.append(th, this._nameEl(f.name), el('div', 'lb-sub' + (f.kind === 'broken' ? ' bad' : ''), sub));
            entry.sub = sub;
            this._wire(card, entry);
            return card;
        }
    }

    global.LibraryBrowser = LibraryBrowser;
    global.drawTerrainCell = drawTerrainCell;
    global.LB_TERRAIN = TERRAIN;
    global.LB_TEAM_COLOR = TEAM_COLOR;
    global.LB_DEFAULT_AVATAR = DEFAULT_AVATAR;
})(window);
