// ============================================================
//  ПЛАШКА ВЫБРАННОГО ЮНИТА + ЗВУКИ ВЫБОРА
//
//  Плашка появляется внизу карты, когда выделена фишка: показывает аватар, имя,
//  остаток мобильности, УЕЗ, концентрацию, бронирование и две кнопки
//  ("Открыть карточку" и "Снять выбор"). Это заготовка под будущие способности:
//  сюда же можно добавлять ряд кнопок заклинаний.
//
//  Звуки выбора: положи файлы в public/sounds/select/ (см. README.txt в этой папке).
//  При выборе каждого СОЮЗНОГО юнита играет следующий по порядку файл, по кругу.
// ============================================================
(function () {
    const $ = (id) => document.getElementById(id);
    const panel = $('selected-unit-panel');
    if (!panel) return;

    const TEAM = {
        player:  { solid: '#00ff66', soft: 'rgba(0,255,0,0.42)',   stripe: 'rgba(0,255,0,0.16)' },
        enemy:   { solid: '#ff4444', soft: 'rgba(255,0,0,0.42)',   stripe: 'rgba(255,0,0,0.18)' },
        neutral: { solid: '#ffee00', soft: 'rgba(255,255,0,0.40)', stripe: 'rgba(255,255,0,0.16)' }
    };
    const pair = (cur, max) => (Number(max) > 0 ? `${cur} / ${max}` : (Number(cur) > 0 ? `${cur}` : '—'));

    let lastSig = '';
    let lastId = null;

    // Вызывается из drawMap(): сама решает, показывать плашку или нет, и не трогает DOM без нужды
    window.updateSelectedPanel = function () {
        const ent = localEntities.find((e) => e.id === selectedEntityId);

        // Игроку нельзя подсматривать за фишками, спрятанными в тумане войны
        let visible = !!ent;
        if (ent && !isEffectiveGM()) {
            const row = visibilityGrid[ent.y];
            if (row && row[ent.x] === 0) visible = false;
        }

        if (!visible) {
            panel.classList.remove('show');
            lastId = null;
            return;
        }

        const sig = [ent.id, ent.name, ent.avatarUrl, ent.avatar, ent.affiliation, ent.dynamicMobility, ent.baseMobility,
            ent.hp, ent.maxHp, ent.concentration, ent.maxConcentration, ent.armor, ent.barrierArmor].join('|');

        if (sig !== lastSig) {
            lastSig = sig;
            const team = TEAM[ent.affiliation] || TEAM.neutral;
            panel.style.setProperty('--team', team.solid);
            panel.style.setProperty('--team-soft', team.soft);
            panel.style.setProperty('--stripe', team.stripe);

            $('sup-mob').textContent = `${ent.dynamicMobility}/${ent.baseMobility}`;
            $('sup-hp').textContent = `${ent.hp} / ${ent.maxHp}`;
            $('sup-conc').textContent = pair(ent.concentration, ent.maxConcentration);
            $('sup-armor').textContent = `${ent.armor} / ${ent.barrierArmor || 0}`;
            $('sup-name').textContent = ent.name;
            $('sup-name').title = ent.name;

            const img = $('sup-avatar');
            const url = ent.avatarUrl || ent.avatar || DEFAULT_AVATAR;
            if (img.getAttribute('src') !== url) {
                img.onerror = () => { img.onerror = null; img.src = DEFAULT_AVATAR; };
                img.src = url;
            }
        }

        // Каждый новый выбор - плашка "проявляется" заново
        if (lastId !== ent.id) {
            lastId = ent.id;
            panel.classList.remove('pop');
            void panel.offsetWidth;
            panel.classList.add('pop');
        }
        panel.classList.add('show');
    };

    window.deselectEntity = function () {
        selectedEntityId = null;
        plannedTarget = null;
        plannedPath = [];
        reachableData = null;
        drawMap();
    };

    $('sup-open').addEventListener('click', () => { if (selectedEntityId) openCharacterCard(selectedEntityId); });
    $('sup-close').addEventListener('click', () => window.deselectEntity());

    // ---------------- ЗВУКИ ВЫБОРА ----------------
    const SFX_VOLUME = 0.6;                 // громкость 0..1
    const SFX_KEY = 'abordage.sfx.muted';
    let muted = false;
    try { muted = localStorage.getItem(SFX_KEY) === '1'; } catch (e) { /* localStorage недоступен - не страшно */ }

    let sounds = [];       // список адресов файлов, по порядку
    let nextIdx = 0;       // какой звук играть следующим
    let lastAudio = null;  // чтобы реплики не накладывались друг на друга

    function loadSoundList() {
        return fetch('/api/sounds/select')
            .then((r) => r.json())
            .then((list) => { sounds = list.map((n) => '/sounds/select/' + encodeURIComponent(n)); })
            .catch(() => { sounds = []; });
    }
    loadSoundList();

    window.playSelectSound = function () {
        if (muted) return;
        if (!sounds.length) { loadSoundList(); return; }   // папка могла наполниться уже во время игры
        const url = sounds[nextIdx % sounds.length];
        nextIdx = (nextIdx + 1) % sounds.length;
        try {
            if (lastAudio) lastAudio.pause();
            const a = new Audio(url);
            a.volume = SFX_VOLUME;
            lastAudio = a;
            const p = a.play();
            if (p && p.catch) p.catch(() => {});
        } catch (e) { /* звук не критичен */ }
    };

    function refreshSfxButton() {
        const b = $('sfx-toggle');
        if (!b) return;
        b.textContent = muted ? '🔇' : '🔊';
        b.title = muted ? 'Звуки выбора юнитов: выключены' : 'Звуки выбора юнитов: включены';
    }
    window.toggleSfx = function () {
        muted = !muted;
        try { localStorage.setItem(SFX_KEY, muted ? '1' : '0'); } catch (e) {}
        refreshSfxButton();
    };
    refreshSfxButton();
})();
