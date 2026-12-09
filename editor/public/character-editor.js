// ============================================================
//  РЕДАКТОР ПЕРСОНАЖА
//  Все поля пресета + аватар с подгонкой (двигать и приближать) + список атак.
//  Внизу «JSON для продвинутых»: сюда позже лягут скрипты способностей. Неизвестные поля файла
//  редактор не трогает и сохраняет как есть.
// ============================================================
App.views.character = class CharacterEditor {
    constructor(app, { path }) { this.app = app; this.path = path; this.dirtyFlag = false; this.listeners = []; }
    isDirty() { return this.dirtyFlag; }
    destroy() { this.listeners.forEach(([t, e, f]) => t.removeEventListener(e, f)); }

    async mount(root) {
        this.root = root;
        try { this.data = await this.app.api.file(this.path); } catch (e) { this.app.ui.toast(e.message, 'err'); this.app.show('browser'); return; }
        const d = this.data;
        d.kind = 'character'; d.name = d.name || baseOf(this.path); d.affiliation = d.affiliation || 'enemy';
        // старые файлы хранили атаки в attackPresets - переносим в presets
        if (!Array.isArray(d.presets)) d.presets = [];
        if (!d.presets.length && Array.isArray(d.attackPresets) && d.attackPresets.length) { d.presets = d.attackPresets; d.attackPresets = []; }
        this.build();
        const onKey = (e) => { if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS') { e.preventDefault(); this.save(); } };
        window.addEventListener('keydown', onKey); this.listeners.push([window, 'keydown', onKey]);
    }

    touch() { this.dirtyFlag = true; this.titleEl.classList.add('dirty'); this.syncJson(); }

    build() {
        const { ui } = this.app, d = this.data;
        this.root.innerHTML = '';
        this.titleEl = h('span', { class: 'title', text: '🧍 ' + d.name });
        const bar = h('div', { class: 'bar' },
            h('button', { class: 'btn ghost small', text: '← Библиотека', onclick: async () => { if (await this.app.guardLeave()) this.app.show('browser'); } }),
            this.titleEl, h('span', { class: 'grow' }), h('span', { class: 'hint', text: this.path }), h('button', { class: 'btn go', text: '💾 Сохранить', onclick: () => this.save() }));

        // ----- левая колонка: аватар -----
        this.pic = h('div', { class: 'pic' }); this.warnEl = h('div', { class: 'warn', style: 'display:none' });
        const ava = h('div', { class: 'ce-ava' }, this.pic, this.warnEl,
            h('button', { class: 'btn small', text: '📁 Выбрать файл…', onclick: () => this.fromFile() }),
            h('button', { class: 'btn small ghost', text: '📚 Из библиотеки', onclick: () => this.fromLibrary() }),
            h('button', { class: 'btn small ghost', text: '🔗 По ссылке…', onclick: () => this.fromUrl() }),
            h('button', { class: 'btn small ghost', text: '✂ Подогнать текущий', onclick: () => this.recrop() }),
            h('button', { class: 'btn small ghost', text: '✕ Убрать', onclick: () => { d.avatarUrl = ''; this.touch(); this.paintAvatar(); } }),
            h('div', { class: 'hint', text: 'Можно перетащить картинку прямо на эту область.' }));
        ['dragover', 'drop'].forEach((ev) => ava.addEventListener(ev, (e) => { e.preventDefault(); if (ev === 'drop' && e.dataTransfer.files[0]) this.cropFrom(ImageTools.blobURL(e.dataTransfer.files[0])); }));

        // ----- правая колонка: поля -----
        const num = (label, key, min = 0, max = 9999) => { const i = h('input', { type: 'number', min, max, value: d[key] ?? 0, onchange: () => { d[key] = Math.max(min, Math.min(max, parseInt(i.value) || 0)); i.value = d[key]; this.touch(); } }); return h('label', { class: 'field' }, label, i); };
        const nameI = h('input', { type: 'text', value: d.name, oninput: () => { d.name = nameI.value; this.titleEl.textContent = '🧍 ' + d.name; this.touch(); } });
        const aff = h('select', { onchange: () => { d.affiliation = aff.value; this.touch(); this.paintAvatar(); } }, [['player', 'Игрок'], ['enemy', 'Враг'], ['neutral', 'Нейтрал']].map(([v, t]) => h('option', { value: v, text: t, selected: d.affiliation === v })));
        const tank = h('input', { type: 'checkbox', checked: !!d.tankWithConcentration, onchange: () => { d.tankWithConcentration = tank.checked; this.touch(); } });
        const desc = h('textarea', { rows: 3, oninput: () => { d.description = desc.value; this.touch(); } }); desc.value = d.description || '';
        this.atkBox = h('div');
        this.jsonBox = h('textarea', { class: 'json', spellcheck: 'false' });
        this.jsonBox.addEventListener('change', () => this.applyJson());
        const form = h('div', {},
            h('div', { class: 'row' }, h('label', { class: 'field', style: 'flex:2 1 240px' }, 'Имя', nameI), h('label', { class: 'field' }, 'Принадлежность', aff)),
            h('div', { class: 'row', style: 'margin-top:10px' }, num('Макс. УЕЗ (здоровье)', 'maxHp'), num('Макс. концентрация', 'maxConcentration'), num('Мобильность (УЕ)', 'mobility')),
            h('div', { class: 'row', style: 'margin-top:10px' }, num('Броня (ХП)', 'armor'), num('Броня барьера', 'barrierArmor'),
                h('label', { class: 'field', style: 'flex-direction:row;align-items:center;gap:8px;text-transform:none' }, tank, 'Танкует концентрацией')),
            h('label', { class: 'field', style: 'margin-top:10px' }, 'Описание', desc),
            h('h3', { class: 'sec', text: 'Атаки' }), this.atkBox,
            h('button', { class: 'btn small ghost', text: '＋ Атака', onclick: () => { d.presets.push({ name: 'Новая атака', attack: '2d6', threshold: 4, range: 10, armorPen: 0 }); this.touch(); this.renderAttacks(); } }),
            h('h3', { class: 'sec', text: 'Дополнительно' }),
            h('details', {}, h('summary', { text: 'JSON файла (для продвинутых — сюда позже лягут скрипты способностей)' }), this.jsonBox));
        this.root.append(bar, h('div', { class: 'ce' }, h('div', { class: 'ce-body' }, ava, form)));
        this.paintAvatar(); this.renderAttacks(); this.syncJson();
    }

    // ---------- аватар ----------
    paintAvatar() {
        const d = this.data; const url = d.avatarUrl || LB_DEFAULT_AVATAR;
        this.pic.style.backgroundImage = `url("${url}${url.startsWith('/media/') ? '?t=' + Date.now() : ''}")`;
        this.pic.style.borderColor = LB_TEAM_COLOR[d.affiliation] || '#fff';
        const remote = /^https?:\/\//i.test(d.avatarUrl || '');
        this.warnEl.style.display = remote ? 'block' : 'none';
        this.warnEl.textContent = remote ? 'Аватар задан ссылкой — она может отвалиться. Нажмите «Подогнать текущий», чтобы сохранить картинку у себя.' : '';
    }
    _slug() { return cleanName(this.data.name, 'avatar'); }
    async cropFrom(src) {
        const blob = await ImageTools.cropDialog({ src, title: 'Подгонка аватара — ' + this.data.name }); if (!blob) return;
        const slug = this._slug(), cur = this.data.avatarUrl || '';
        const overwrite = cur === `/media/avatars/${slug}.webp` || cur === `/media/avatars/${slug}.png`;
        try {
            const r = await this.app.api.upload('media/avatars', slug, blob, overwrite);
            this.data.avatarUrl = '/' + r.path; this.touch(); this.paintAvatar(); this.app.ui.toast('Аватар сохранён: ' + r.path);
        } catch (e) { this.app.ui.toast(e.message, 'err'); }
    }
    async fromFile() { const f = await this.app.ui.pickFile(); if (f) this.cropFrom(ImageTools.blobURL(f)); }
    async fromLibrary() { const u = await this.app.ui.pickImage('media/avatars'); if (u) { this.data.avatarUrl = u; this.touch(); this.paintAvatar(); } }
    async fromUrl() {
        const url = await this.app.ui.prompt('Аватар по ссылке', '', 'Ссылка на картинку (http…)'); if (!url) return;
        try { const blob = await this.app.api.proxy(url.trim()); this.cropFrom(ImageTools.blobURL(blob)); } catch (e) { this.app.ui.toast(e.message, 'err'); }
    }
    async recrop() {
        const u = this.data.avatarUrl; if (!u) { this.app.ui.toast('Сначала выберите картинку', 'err'); return; }
        try { const src = /^https?:\/\//i.test(u) ? ImageTools.blobURL(await this.app.api.proxy(u)) : u; this.cropFrom(src); } catch (e) { this.app.ui.toast(e.message, 'err'); }
    }

    // ---------- атаки ----------
    renderAttacks() {
        const d = this.data; this.atkBox.innerHTML = '';
        if (!d.presets.length) { this.atkBox.append(h('div', { class: 'hint', text: 'Атак нет. Бросок записывается как «3d6»: три шестигранных кубика.' })); return; }
        this.atkBox.append(h('div', { class: 'atk' }, ['Название', 'Бросок', 'П/П', 'Дальность', 'Б/П', ''].map((t) => h('span', { class: 'atk-h', text: t }))));
        d.presets.forEach((p, i) => {
            const nm = h('input', { class: 'inp', value: p.name || '', oninput: () => { p.name = nm.value; this.touch(); } });
            const at = h('input', { class: 'inp' + (/^\d{1,3}d\d{1,4}$/i.test(p.attack || '') ? '' : ' bad'), value: p.attack || '', placeholder: '3d6', oninput: () => { p.attack = at.value.trim().toLowerCase(); at.classList.toggle('bad', !/^\d{1,3}d\d{1,4}$/.test(p.attack)); this.touch(); } });
            const n = (key) => { const e = h('input', { class: 'inp', type: 'number', value: p[key] ?? 0, onchange: () => { p[key] = parseInt(e.value) || 0; this.touch(); } }); return e; };
            this.atkBox.append(h('div', { class: 'atk' }, nm, at, n('threshold'), n('range'), n('armorPen'), h('button', { class: 'btn small danger', text: '✕', onclick: () => { d.presets.splice(i, 1); this.touch(); this.renderAttacks(); } })));
        });
        this.atkBox.append(h('div', { class: 'hint', text: 'П/П — порог попадания, Б/П — бронепробитие.' }));
    }

    // ---------- JSON ----------
    syncJson() { if (this.jsonBox && document.activeElement !== this.jsonBox) this.jsonBox.value = JSON.stringify(this.data, null, 2); }
    applyJson() {
        try { const o = JSON.parse(this.jsonBox.value); if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error('нужен объект {…}'); o.kind = 'character'; this.data = o; this.dirtyFlag = true; this.build(); this.titleEl.classList.add('dirty'); this.app.ui.toast('JSON применён'); }
        catch (e) { this.app.ui.toast('Ошибка JSON: ' + e.message, 'err'); }
    }

    async save() {
        const d = this.data;
        const bad = (d.presets || []).find((p) => !/^\d{1,3}d\d{1,4}$/.test(String(p.attack || '').toLowerCase()));
        if (bad) { this.app.ui.toast(`Атака «${bad.name}»: бросок должен быть вида 3d6`, 'err'); return; }
        if (!String(d.name || '').trim()) { this.app.ui.toast('Укажите имя персонажа', 'err'); return; }
        try { await this.app.api.saveJson(this.path, d); this.dirtyFlag = false; this.titleEl.classList.remove('dirty'); this.app.ui.toast('Персонаж сохранён'); }
        catch (e) { this.app.ui.toast('Не удалось сохранить: ' + e.message, 'err'); }
    }
};
