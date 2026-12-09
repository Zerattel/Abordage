// ============================================================
//  РЕДАКТОР КАРТЫ
//  Вкладки справа: «Рисование» (клетки), «Фишки» (расстановка), «Карта» (размер, раунд, фон).
//  Q / E - переключение режима кисти: кисть → рамка → залитая рамка.
//  1-6 - тип клетки, B / V / M - вкладки, Ctrl+Z / Ctrl+Y - отмена/повтор, Ctrl+S - сохранить.
//  Колесо - зум, СКМ / ПКМ / Пробел+ЛКМ - двигать карту.
// ============================================================
App.views.map = class MapEditor {
    constructor(app, { path }) {
        this.app = app; this.path = path;
        this.CELL = 40;
        this.cam = { x: 0, y: 0, zoom: 1 }; this.dpr = 1;
        this.tab = 'paint';            // 'paint' | 'ents' | 'map'
        this.shape = 'brush';          // 'brush' | 'rect' | 'fill'
        this.terrain = 2;
        this.hover = null; this.stroke = null; this.preview = null; this.drag = null; this.pan = null; this.space = false;
        this.sel = -1; this.placing = null;
        this.history = []; this.future = []; this.lastSnap = ''; this.dirtyFlag = false;
        this.bgImg = null; this.avCache = {};
        this.listeners = [];
    }
    isDirty() { return this.dirtyFlag; }

    async mount(root) {
        this.root = root;
        root.append(h('div', { class: 'hint', style: 'padding:20px', text: 'Загрузка карты…' }));
        let data;
        try { data = await this.app.api.file(this.path); } catch (e) { this.app.ui.toast(e.message, 'err'); this.app.show('browser'); return; }
        this.data = data;
        this.name = data.name || baseOf(this.path);
        const gridIn = Array.isArray(data.grid) ? data.grid : [];
        this.size = Math.max(5, Math.min(100, parseInt(data.size) || gridIn.length || 20));
        this.grid = Array.from({ length: this.size }, (_, y) => Array.from({ length: this.size }, (_, x) => { const v = gridIn[y] && gridIn[y][x]; return Number.isInteger(v) && v >= 0 && v <= 5 ? v : 1; }));
        this.entities = Array.isArray(data.entities) ? data.entities.map((e) => Object.assign({}, e)) : [];
        this.round = Math.max(1, parseInt(data.currentRound) || 1);
        this.background = typeof data.background === 'string' ? data.background : '';
        this.loadBackground();
        this.lastSnap = this.snapshot();
        this.build(root);
        this.fit();
    }

    // ---------------- построение интерфейса ----------------
    build(root) {
        root.innerHTML = '';
        const B = (text, cls, run, title) => h('button', { class: 'btn ' + (cls || ''), text, onclick: run, title: title || '' });
        this.titleEl = h('span', { class: 'title' });
        this.undoBtn = B('↶', 'ghost small', () => this.undo(), 'Отменить (Ctrl+Z)');
        this.redoBtn = B('↷', 'ghost small', () => this.redo(), 'Повторить (Ctrl+Y)');
        const bar = h('div', { class: 'bar' }, B('← Библиотека', 'ghost small', async () => { if (await this.app.guardLeave()) this.app.show('browser'); }),
            this.titleEl, h('span', { class: 'grow' }), this.undoBtn, this.redoBtn, B('⌖ Вид', 'ghost small', () => this.fit(), 'Показать всю карту'), B('💾 Сохранить', 'go', () => this.save(), 'Ctrl+S'));
        this.canvas = h('canvas'); this.status = h('div', { class: 'me-status' });
        const stage = h('div', { class: 'me-stage' }, this.canvas, this.status); this.stage = stage;
        this.tabsEl = h('div', { class: 'tabs' });
        this.paneEl = h('div', { class: 'pane' });
        const side = h('div', { class: 'me-side' }, this.tabsEl, this.paneEl);
        root.append(h('div', { class: 'me' }, bar, h('div', { class: 'me-body' }, stage, side)));
        this.ctx = this.canvas.getContext('2d');
        this.bindCanvas(); this.renderTabs(); this.renderPane(); this.updateTitle(); this.measure();
        this.ro = new ResizeObserver(() => { this.measure(); this.draw(); }); this.ro.observe(stage);
        this.on(window, 'keydown', (e) => this.onKey(e)); this.on(window, 'keyup', (e) => { if (e.code === 'Space') this.space = false; });
    }
    on(target, ev, fn, opts) { target.addEventListener(ev, fn, opts); this.listeners.push([target, ev, fn, opts]); }
    destroy() { this.listeners.forEach(([t, ev, fn, o]) => t.removeEventListener(ev, fn, o)); if (this.ro) this.ro.disconnect(); }
    updateTitle() { this.titleEl.textContent = '🗺 ' + this.name; this.titleEl.classList.toggle('dirty', this.dirtyFlag); this.undoBtn.disabled = !this.history.length; this.redoBtn.disabled = !this.future.length; }

    renderTabs() {
        this.tabsEl.innerHTML = '';
        [['paint', '🖌 Рисование'], ['ents', '🧍 Фишки'], ['map', '⚙ Карта']].forEach(([k, t]) => this.tabsEl.append(h('div', { class: 'tab' + (this.tab === k ? ' on' : ''), text: t, onclick: () => this.setTab(k) })));
    }
    setTab(k) { this.tab = k; this.preview = null; this.stroke = null; if (k !== 'ents') this.placing = null; this.renderTabs(); this.renderPane(); this.draw(); }

    renderPane() {
        const p = this.paneEl; p.innerHTML = '';
        if (this.tab === 'paint') {
            p.append(h('div', { class: 'hint', text: 'Тип клетки (клавиши 1–6):' }));
            p.append(h('div', { class: 'pal' }, LB_TERRAIN.map((t) => h('button', { class: 'btn small ' + (this.terrain === t.v ? 'on' : 'ghost'), text: `${t.key} ${t.name}`, onclick: () => { this.terrain = t.v; this.renderPane(); } }))));
            p.append(h('div', { class: 'hint', style: 'margin-top:6px', text: 'Режим кисти (клавиши Q ‹ › E):' }));
            const modes = [['brush', '✏ Кисть'], ['rect', '▭ Рамка'], ['fill', '▮ Залитый прямоугольник']];
            p.append(h('div', { class: 'pal' }, modes.map(([k, t]) => h('button', { class: 'btn small ' + (this.shape === k ? 'on' : 'ghost'), text: t, onclick: () => { this.shape = k; this.renderPane(); this.draw(); } }))));
            p.append(h('div', { class: 'hint', text: 'Рамка и заливка: зажмите ЛКМ в одном углу и ведите в противоположный. «Поле» стирает любые объекты.' }));
        } else if (this.tab === 'ents') this.renderEntsPane(p);
        else this.renderMapPane(p);
    }

    renderMapPane(p) {
        const nameI = h('input', { value: this.name, onchange: () => { this.name = nameI.value.trim() || this.name; this.commit(); } });
        const sizeI = h('input', { type: 'number', min: 5, max: 100, value: this.size });
        const roundI = h('input', { type: 'number', min: 1, value: this.round, onchange: () => { this.round = Math.max(1, parseInt(roundI.value) || 1); this.commit(); } });
        const prev = h('div', { class: 'bgprev' }); if (this.background) prev.style.backgroundImage = `url("${this.background}")`;
        p.append(h('label', { class: 'field' }, 'Название карты', nameI),
            h('div', { class: 'row' }, h('label', { class: 'field' }, 'Размер сетки (5–100)', sizeI), h('button', { class: 'btn small', text: 'Применить', onclick: () => this.resize(parseInt(sizeI.value)) })),
            h('label', { class: 'field' }, 'Текущий раунд (в сохранении)', roundI),
            h('h3', { class: 'sec', text: 'Фон карты' }), prev,
            h('div', { class: 'row' },
                h('button', { class: 'btn small', text: 'Выбрать…', onclick: async () => { const u = await this.app.ui.pickImage('media/maps'); if (u) { this.background = u; this.loadBackground(); this.commit(); this.renderPane(); } } }),
                h('button', { class: 'btn small ghost', text: 'Убрать', onclick: () => { this.background = ''; this.bgImg = null; this.commit(); this.renderPane(); this.draw(); } })),
            h('div', { class: 'hint', text: 'Фон растягивается на всю сетку как есть. Картинки добавляются в библиотеке (кнопка «Картинки»).' }));
    }

    renderEntsPane(p) {
        p.append(h('button', { class: 'btn', text: '＋ Добавить персонажа…', onclick: () => this.pickPlace() }));
        if (this.placing) p.append(h('div', { class: 'warn', text: `Ставим «${this.placing.name}»: кликайте по клеткам. Esc — закончить.` }));
        const list = h('div', { class: 'ent-list' });
        if (!this.entities.length) list.append(h('div', { class: 'hint', style: 'padding:8px', text: 'Фишек пока нет.' }));
        this.entities.forEach((e, i) => list.append(h('div', { class: 'ent-item' + (i === this.sel ? ' sel' : ''), onclick: () => { this.sel = i; this.renderPane(); this.draw(); } },
            h('span', { class: 'dot', style: `background:${LB_TEAM_COLOR[e.affiliation] || '#f44'}` }), h('span', { text: `${e.name || 'Без имени'}  [${e.x}, ${e.y}]` }))));
        p.append(list);
        const e = this.entities[this.sel];
        if (e) this.renderInspector(p, e);
    }

    renderInspector(p, e) {
        const runtime = !!e.id;  // фишка из настоящего сохранения игры (а не заготовка из библиотеки)
        const num = (label, key, min = 0, max = 9999) => { const i = h('input', { type: 'number', min, max, value: e[key] ?? 0, onchange: () => { e[key] = Math.max(min, Math.min(max, parseInt(i.value) || 0)); this.commit(); this.draw(); } }); return h('label', { class: 'field' }, label, i); };
        const nameI = h('input', { value: e.name || '', onchange: () => { e.name = nameI.value; this.commit(); this.renderPane(); this.draw(); } });
        const aff = h('select', { onchange: () => { e.affiliation = aff.value; this.commit(); this.renderPane(); this.draw(); } }, [['player', 'Игрок'], ['enemy', 'Враг'], ['neutral', 'Нейтрал']].map(([v, t]) => h('option', { value: v, text: t, selected: (e.affiliation || 'enemy') === v })));
        p.append(h('h3', { class: 'sec', text: 'Выбранная фишка' }), h('label', { class: 'field' }, 'Имя', nameI), h('label', { class: 'field' }, 'Принадлежность', aff),
            h('div', { class: 'row' }, num('X', 'x', 0, this.size - 1), num('Y', 'y', 0, this.size - 1)));
        if (runtime) {
            p.append(h('div', { class: 'row' }, num('УЕЗ', 'hp'), num('Макс. УЕЗ', 'maxHp')), h('div', { class: 'row' }, num('Концентр.', 'concentration'), num('Макс. конц.', 'maxConcentration')),
                h('div', { class: 'row' }, num('Мобильн.', 'baseMobility'), num('Остаток УЕ', 'dynamicMobility')), h('div', { class: 'row' }, num('Броня', 'armor'), num('Барьер', 'barrierArmor')));
        } else {
            p.append(h('div', { class: 'row' }, num('Макс. УЕЗ', 'maxHp'), num('Макс. конц.', 'maxConcentration')), h('div', { class: 'row' }, num('Мобильность', 'mobility'), num('Броня', 'armor')), num('Барьер', 'barrierArmor'));
        }
        p.append(h('div', { class: 'row' },
            h('button', { class: 'btn small ghost', text: 'Аватар…', onclick: async () => { const u = await this.app.ui.pickImage('media/avatars'); if (u) { e.avatarUrl = u; this.commit(); this.draw(); } } }),
            e.ref ? h('button', { class: 'btn small ghost', text: '↻ Из файла', title: 'Заново взять параметры из ' + e.ref, onclick: () => this.reloadFromRef(e) }) : null,
            h('button', { class: 'btn small danger', text: '🗑 Убрать', onclick: () => this.removeEntity(this.sel) })));
        if (runtime) p.append(h('div', { class: 'hint', text: 'Это фишка из игрового сохранения (с уроном, эффектами и т.п.). Редактируются основные поля, остальное сохранится как есть.' }));
    }

    // ---------------- действия с фишками ----------------
    async pickPlace() {
        const r = await this.app.ui.pickCharacter(); if (!r) return;
        this.placing = Object.assign({}, r.data, { __path: r.path }); this.renderPane(); this.draw();
    }
    placeAt(x, y) {
        const base = JSON.parse(JSON.stringify(this.placing)); const ref = base.__path; delete base.__path; delete base.kind;
        this.entities.push(Object.assign(base, { x, y, ref })); this.sel = this.entities.length - 1; this.commit(); this.renderPane(); this.draw();
    }
    async reloadFromRef(e) {
        try { const d = await this.app.api.file(e.ref); delete d.kind; Object.assign(e, d, { x: e.x, y: e.y, ref: e.ref }); this.commit(); this.renderPane(); this.draw(); this.app.ui.toast('Параметры обновлены из файла'); }
        catch (err) { this.app.ui.toast('Не удалось прочитать ' + e.ref + ': ' + err.message, 'err'); }
    }
    removeEntity(i) { if (i < 0 || i >= this.entities.length) return; this.entities.splice(i, 1); this.sel = -1; this.commit(); this.renderPane(); this.draw(); }

    // ---------------- история ----------------
    snapshot() { return JSON.stringify({ g: this.grid.map((r) => r.join('')), e: this.entities, s: this.size, b: this.background, r: this.round, n: this.name }); }
    restore(s) {
        const o = JSON.parse(s); this.size = o.s; this.grid = o.g.map((r) => [...r].map(Number)); this.entities = o.e; this.background = o.b; this.round = o.r; this.name = o.n;
        this.sel = Math.min(this.sel, this.entities.length - 1); this.loadBackground();
    }
    commit() {
        const s = this.snapshot(); if (s === this.lastSnap) return;
        this.history.push(this.lastSnap); if (this.history.length > 80) this.history.shift();
        this.lastSnap = s; this.future = []; this.dirtyFlag = true; this.updateTitle();
    }
    undo() { if (!this.history.length) return; this.future.push(this.lastSnap); this.lastSnap = this.history.pop(); this.restore(this.lastSnap); this.dirtyFlag = true; this.afterHistory(); }
    redo() { if (!this.future.length) return; this.history.push(this.lastSnap); this.lastSnap = this.future.pop(); this.restore(this.lastSnap); this.dirtyFlag = true; this.afterHistory(); }
    afterHistory() { this.updateTitle(); this.renderPane(); this.draw(); }

    resize(n) {
        n = Math.max(5, Math.min(100, n || this.size)); if (n === this.size) return;
        const g = Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_, x) => (y < this.size && x < this.size ? this.grid[y][x] : 1)));
        this.grid = g; this.size = n; this.entities.forEach((e) => { e.x = Math.min(e.x, n - 1); e.y = Math.min(e.y, n - 1); });
        this.commit(); this.renderPane(); this.fit();
    }

    async save() {
        const out = Object.assign({}, this.data, { kind: 'map', name: this.name, size: this.size, grid: this.grid, background: this.background, currentRound: this.round, entities: this.entities });
        try { await this.app.api.saveJson(this.path, out); this.data = out; this.dirtyFlag = false; this.updateTitle(); this.app.ui.toast('Карта сохранена'); }
        catch (e) { this.app.ui.toast('Не удалось сохранить: ' + e.message, 'err'); }
    }

    // ---------------- холст ----------------
    loadBackground() {
        this.bgImg = null; if (!this.background) return;
        const img = new Image(); img.onload = () => { this.bgImg = img; this.draw(); }; img.onerror = () => { this.bgImg = null; }; img.src = this.background;
    }
    avatar(url) {
        if (!url) return null; let i = this.avCache[url];
        if (!i) { i = new Image(); i.onload = () => this.draw(); i.src = url; this.avCache[url] = i; }
        return i.complete && i.naturalWidth > 0 ? i : null;
    }
    measure() { const r = this.stage.getBoundingClientRect(); this.vw = r.width; this.vh = r.height; this.dpr = window.devicePixelRatio || 1; const w = Math.max(1, Math.round(r.width * this.dpr)), hh = Math.max(1, Math.round(r.height * this.dpr)); if (this.canvas.width !== w || this.canvas.height !== hh) { this.canvas.width = w; this.canvas.height = hh; } }
    fit() {
        this.measure(); const W = this.size * this.CELL; if (!this.vw || !this.vh) return;
        const z = Math.min((this.vw - 60) / W, (this.vh - 60) / W); this.cam.zoom = Math.max(0.1, Math.min(2, z));
        this.cam.x = W / 2 - this.vw / this.cam.zoom / 2; this.cam.y = W / 2 - this.vh / this.cam.zoom / 2; this.draw();
    }
    clampCam() { const W = this.size * this.CELL, vw = this.vw / this.cam.zoom, vh = this.vh / this.cam.zoom; this.cam.x = Math.min(Math.max(this.cam.x, -vw * 0.5), W - vw * 0.5); this.cam.y = Math.min(Math.max(this.cam.y, -vh * 0.5), W - vh * 0.5); }
    cellAt(cx, cy) {
        const r = this.canvas.getBoundingClientRect();
        return { x: Math.floor(((cx - r.left) / this.cam.zoom + this.cam.x) / this.CELL), y: Math.floor(((cy - r.top) / this.cam.zoom + this.cam.y) / this.CELL) };
    }
    inside(c) { return c && c.x >= 0 && c.y >= 0 && c.x < this.size && c.y < this.size; }
    requestDraw() { if (this._raf) return; this._raf = requestAnimationFrame(() => { this._raf = 0; this.draw(); }); }

    draw() {
        if (!this.ctx || !this.vw) return;
        const g = this.ctx, C = this.CELL, z = this.cam.zoom, k = this.dpr * z, W = this.size * C;
        g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, this.canvas.width, this.canvas.height);
        g.setTransform(k, 0, 0, k, -this.cam.x * k, -this.cam.y * k);
        g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.lineWidth = 1;
        g.fillStyle = '#0d0d0d'; g.fillRect(0, 0, W, W);
        if (this.bgImg) g.drawImage(this.bgImg, 0, 0, W, W);
        const x0 = Math.max(0, Math.floor(this.cam.x / C)), y0 = Math.max(0, Math.floor(this.cam.y / C));
        const x1 = Math.min(this.size - 1, Math.ceil((this.cam.x + this.vw / z) / C)), y1 = Math.min(this.size - 1, Math.ceil((this.cam.y + this.vh / z) / C));
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { drawTerrainCell(g, this.grid[y][x], x * C, y * C, C); g.strokeStyle = 'rgba(255,255,255,0.12)'; g.strokeRect(x * C, y * C, C, C); }
        if (this.preview) { g.fillStyle = 'rgba(255,238,0,0.35)'; this.preview.forEach(([x, y]) => g.fillRect(x * C, y * C, C, C)); g.strokeStyle = '#ffee00'; this.preview.forEach(([x, y]) => g.strokeRect(x * C + 0.5, y * C + 0.5, C - 1, C - 1)); }
        this.entities.forEach((e, i) => {
            const cx = (e.x + 0.5) * C, cy = (e.y + 0.5) * C, r = C * 0.38, col = LB_TEAM_COLOR[e.affiliation] || '#ff4444';
            g.beginPath(); g.arc(cx, cy, r + 2, 0, 6.283); g.fillStyle = col; g.fill();
            const av = this.avatar(e.avatarUrl);
            g.save(); g.beginPath(); g.arc(cx, cy, r, 0, 6.283); g.clip(); if (av) g.drawImage(av, cx - r, cy - r, r * 2, r * 2); else { g.fillStyle = '#222'; g.fill(); } g.restore();
            if (i === this.sel) { g.beginPath(); g.arc(cx, cy, r + 5, 0, 6.283); g.strokeStyle = '#fff'; g.lineWidth = 2; g.setLineDash([5, 4]); g.stroke(); g.setLineDash([]); g.lineWidth = 1; }
            if (z > 0.45) { g.font = `bold ${Math.round(C * 0.28)}px "Exo 2", sans-serif`; g.fillStyle = '#fff'; g.strokeStyle = '#000'; g.lineWidth = 3; g.textAlign = 'center'; const nm = (e.name || '').slice(0, 14); g.strokeText(nm, cx, cy + r + C * 0.3); g.fillText(nm, cx, cy + r + C * 0.3); g.textAlign = 'left'; g.lineWidth = 1; }
        });
        if (this.hover && this.inside(this.hover)) { g.strokeStyle = this.placing ? '#00ff66' : '#ffee00'; g.lineWidth = 2 / z; g.strokeRect(this.hover.x * C, this.hover.y * C, C, C); g.lineWidth = 1; }
        g.strokeStyle = 'rgba(255,255,255,0.4)'; g.lineWidth = 2 / z; g.strokeRect(0, 0, W, W);
        const shapeName = { brush: 'Кисть', rect: 'Рамка', fill: 'Залитый прямоугольник' }[this.shape];
        const t = LB_TERRAIN.find((q) => q.v === this.terrain).name;
        const hc = this.hover && this.inside(this.hover) ? `Клетка [${this.hover.x}, ${this.hover.y}] · ${(LB_TERRAIN.find((q) => q.v === this.grid[this.hover.y][this.hover.x]) || {}).name}` : '';
        this.status.textContent = ''; [hc, this.tab === 'paint' ? `Q ‹ ${shapeName} › E · ${t}` : '', `Зум ${Math.round(z * 100)}%`].filter(Boolean).forEach((s) => this.status.append(h('span', { text: s })));
    }

    // ---------------- мышь ----------------
    bindCanvas() {
        const cv = this.canvas;
        cv.addEventListener('contextmenu', (e) => e.preventDefault());
        cv.addEventListener('mousedown', (e) => this.down(e));
        this.on(window, 'mousemove', (e) => this.move(e));
        this.on(window, 'mouseup', (e) => this.up(e));
        cv.addEventListener('mouseleave', () => { if (!this.stroke && !this.drag) { this.hover = null; this.requestDraw(); } });
        cv.addEventListener('wheel', (e) => {
            e.preventDefault(); const r = cv.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
            const old = this.cam.zoom, nz = Math.max(0.1, Math.min(4, old * Math.exp(-Math.max(-300, Math.min(300, e.deltaY)) * 0.0015)));
            const wx = this.cam.x + px / old, wy = this.cam.y + py / old; this.cam.zoom = nz; this.cam.x = wx - px / nz; this.cam.y = wy - py / nz; this.clampCam(); this.requestDraw();
        }, { passive: false });
    }
    down(e) {
        const c = this.cellAt(e.clientX, e.clientY);
        if (e.button === 1 || e.button === 2 || (e.button === 0 && (this.space || this.tab === 'map'))) {
            this.pan = { sx: e.clientX, sy: e.clientY, cx: this.cam.x, cy: this.cam.y }; this.canvas.classList.add('pan'); e.preventDefault(); return;
        }
        if (e.button !== 0) return;
        if (this.tab === 'paint') {
            if (!this.inside(c)) return;
            this.stroke = { start: c, last: c };
            if (this.shape === 'brush') { this.paint([[c.x, c.y]]); } else { this.preview = this.rectCells(c, c, this.shape === 'fill'); }
            this.requestDraw();
        } else if (this.tab === 'ents') {
            if (this.placing) { if (this.inside(c)) this.placeAt(c.x, c.y); return; }
            let hit = -1; this.entities.forEach((en, i) => { if (en.x === c.x && en.y === c.y) hit = i; });
            this.sel = hit; this.renderPane();
            if (hit >= 0) this.drag = { i: hit, moved: false };
            this.requestDraw();
        }
    }
    move(e) {
        if (this.pan) { this.cam.x = this.pan.cx - (e.clientX - this.pan.sx) / this.cam.zoom; this.cam.y = this.pan.cy - (e.clientY - this.pan.sy) / this.cam.zoom; this.clampCam(); this.requestDraw(); return; }
        const r = this.canvas.getBoundingClientRect();
        if (!this.stroke && !this.drag && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) return;
        const c = this.cellAt(e.clientX, e.clientY); this.hover = c;
        if (this.stroke) {
            const cc = { x: Math.max(0, Math.min(this.size - 1, c.x)), y: Math.max(0, Math.min(this.size - 1, c.y)) };
            if (this.shape === 'brush') { if (cc.x !== this.stroke.last.x || cc.y !== this.stroke.last.y) { this.paint(this.lineCells(this.stroke.last, cc)); this.stroke.last = cc; } }
            else this.preview = this.rectCells(this.stroke.start, cc, this.shape === 'fill');
        } else if (this.drag && this.inside(c)) {
            const en = this.entities[this.drag.i]; if (en.x !== c.x || en.y !== c.y) { en.x = c.x; en.y = c.y; this.drag.moved = true; }
        }
        this.requestDraw();
    }
    up() {
        if (this.pan) { this.pan = null; this.canvas.classList.remove('pan'); return; }
        if (this.stroke) { if (this.preview) { this.paint(this.preview); this.preview = null; } this.stroke = null; this.commit(); this.requestDraw(); }
        if (this.drag) { if (this.drag.moved) { this.commit(); this.renderPane(); } this.drag = null; }
    }
    paint(cells) { cells.forEach(([x, y]) => { if (this.grid[y] && this.grid[y][x] !== undefined) this.grid[y][x] = this.terrain; }); }
    lineCells(a, b) {                                     // линия Брезенхэма: без дырок при быстром движении мыши
        const out = []; let x = a.x, y = a.y; const dx = Math.abs(b.x - x), dy = -Math.abs(b.y - y), sx = x < b.x ? 1 : -1, sy = y < b.y ? 1 : -1; let err = dx + dy;
        for (let n = 0; n < 400; n++) { out.push([x, y]); if (x === b.x && y === b.y) break; const e2 = 2 * err; if (e2 >= dy) { err += dy; x += sx; } if (e2 <= dx) { err += dx; y += sy; } }
        return out;
    }
    rectCells(a, b, filled) {
        const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y), out = [];
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (filled || x === x0 || x === x1 || y === y0 || y === y1) out.push([x, y]);
        return out;
    }

    // ---------------- клавиши (по коду клавиши: работают и на русской раскладке) ----------------
    onKey(e) {
        if (document.querySelector('#modal-root .ov')) return;
        const tag = (e.target.tagName || '').toLowerCase(); const typing = tag === 'input' || tag === 'textarea' || tag === 'select';
        if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS') { e.preventDefault(); this.save(); return; }
        if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') { e.preventDefault(); if (e.shiftKey) this.redo(); else this.undo(); return; }
        if ((e.ctrlKey || e.metaKey) && e.code === 'KeyY') { e.preventDefault(); this.redo(); return; }
        if (typing) return;
        if (e.code === 'Space') { this.space = true; e.preventDefault(); return; }
        const shapes = ['brush', 'rect', 'fill'];
        if (e.code === 'KeyQ' || e.code === 'KeyE') { this.shape = shapes[(shapes.indexOf(this.shape) + (e.code === 'KeyE' ? 1 : 2)) % 3]; if (this.tab !== 'paint') this.setTab('paint'); else { this.renderPane(); this.draw(); } return; }
        const dig = /^Digit([1-6])$/.exec(e.code); if (dig) { this.terrain = LB_TERRAIN[+dig[1] - 1].v; if (this.tab !== 'paint') this.setTab('paint'); else this.renderPane(); this.draw(); return; }
        if (e.code === 'KeyB') this.setTab('paint'); else if (e.code === 'KeyV') this.setTab('ents'); else if (e.code === 'KeyM') this.setTab('map');
        else if (e.code === 'Escape') { if (this.placing) { this.placing = null; this.renderPane(); this.draw(); } else { this.sel = -1; this.renderPane(); this.draw(); } }
        else if ((e.code === 'Delete' || e.code === 'Backspace') && this.tab === 'ents') this.removeEntity(this.sel);
    }
};
