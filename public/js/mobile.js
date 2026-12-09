// ============================================================
//  МОБИЛЬНАЯ ВЕРСИЯ И УПРАВЛЕНИЕ КАСАНИЯМИ
//    * один палец - двигать карту, касание - обычный клик (выбор, ход, атака), щипок двумя пальцами - зум;
//    * очередь, журнал и инструменты Рассказчика на узком экране прячутся в выезжающие панели;
//    * клик по плашке в очереди плавно переносит камеру к фишке.
//  Скрипт подключается ДО основного, к переменным app.html обращаемся только внутри функций.
// ============================================================
let lastTouchTime = 0; // когда было последнее касание (чтобы не обрабатывать "эхо" мыши после касания)

function isMobileLayout() { return window.matchMedia('(max-width: 860px)').matches; }
function toggleSidebar() { document.body.classList.toggle('drawer-left'); document.body.classList.remove('drawer-right'); }
function toggleLogPanel() {
    if (isMobileLayout()) { document.body.classList.toggle('drawer-right'); document.body.classList.remove('drawer-left'); }
    else document.getElementById('system-log-panel').classList.toggle('hidden-mobile');
}
function toggleGmTools() { document.body.classList.toggle('gm-open'); }
function closeMobilePanels() { document.body.classList.remove('drawer-left', 'drawer-right', 'gm-open'); }

// ---------------- плавный перелёт камеры ----------------
let flyAnim = null;
function flyCameraTo(wx, wy, zoom) {
    const z1 = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, zoom || cam.zoom));
    const lift = Math.min(60, viewH * 0.1);                  // фишка чуть выше центра: снизу плашка выбранного юнита
    const x1 = wx - viewW / z1 / 2, y1 = wy - (viewH / 2 - lift) / z1;
    const x0 = cam.x, y0 = cam.y, z0 = cam.zoom, t0 = performance.now(), DUR = 380;
    const token = flyAnim = {};
    const step = (now) => {
        if (flyAnim !== token) return;                       // пользователь взял камеру сам - выходим
        const t = Math.min(1, (now - t0) / DUR), k = 1 - Math.pow(1 - t, 3);
        cam.zoom = z0 + (z1 - z0) * k; cam.x = x0 + (x1 - x0) * k; cam.y = y0 + (y1 - y0) * k;
        clampCamera(); syncZoomUI(); requestRedraw();
        if (t < 1) requestAnimationFrame(step); else flyAnim = null;
    };
    requestAnimationFrame(step);
}
function flyToEntity(id) {
    const e = localEntities.find((x) => x.id === id); if (!e) return;
    if (!isEffectiveGM()) { const row = visibilityGrid[e.y]; if (row && row[e.x] === 0) return; }   // игроку не показываем спрятанных в тумане
    flyCameraTo((e.x + 0.5) * CELL_SIZE, (e.y + 0.5) * CELL_SIZE);
}

// ---------------- касания ----------------
(function setupTouch() {
    const map = document.getElementById('battle-map');
    if (!map) return;
    const pts = new Map();       // активные пальцы
    let g = null;                // текущий жест
    const TAP_MOVE = 8;          // сдвиг (px), после которого касание считается перетаскиванием
    const mid = () => { const [a, b] = [...pts.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 }; };

    function startPan(p, moved) { g = { type: 'pan', sx: p.x, sy: p.y, cx: cam.x, cy: cam.y, moved: !!moved, t: Date.now() }; }
    function startPinch() {
        const m = mid(), r = map.getBoundingClientRect();
        g = { type: 'pinch', d0: m.d, z0: cam.zoom, wx: cam.x + (m.x - r.left) / cam.zoom, wy: cam.y + (m.y - r.top) / cam.zoom, moved: true };
    }

    map.addEventListener('pointerdown', (e) => {
        if (e.pointerType !== 'touch') return;
        lastTouchTime = Date.now(); flyAnim = null;
        try { map.setPointerCapture(e.pointerId); } catch (err) { /* не критично */ }
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pts.size === 1) startPan(pts.get(e.pointerId)); else if (pts.size === 2) startPinch();
        e.preventDefault();
    });
    map.addEventListener('pointermove', (e) => {
        if (e.pointerType !== 'touch' || !pts.has(e.pointerId)) return;
        lastTouchTime = Date.now();
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (!g) return;
        if (g.type === 'pinch' && pts.size >= 2) {
            const m = mid(), r = map.getBoundingClientRect();
            const nz = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, g.z0 * m.d / g.d0));
            cam.zoom = nz; cam.x = g.wx - (m.x - r.left) / nz; cam.y = g.wy - (m.y - r.top) / nz;
            clampCamera(); syncZoomUI(); requestRedraw();
        } else if (g.type === 'pan') {
            const p = pts.get(e.pointerId), dx = p.x - g.sx, dy = p.y - g.sy;
            if (!g.moved && Math.hypot(dx, dy) > TAP_MOVE) g.moved = true;
            if (g.moved) { cam.x = g.cx - dx / cam.zoom; cam.y = g.cy - dy / cam.zoom; clampCamera(); requestRedraw(); }
        }
    });
    function end(e) {
        if (e.pointerType !== 'touch') return;
        lastTouchTime = Date.now();
        const was = g, onlyOne = pts.size === 1;
        pts.delete(e.pointerId);
        // Короткое касание без сдвига - обычный клик по карте
        if (was && was.type === 'pan' && onlyOne && !was.moved && e.type === 'pointerup' && Date.now() - was.t < 700) {
            handleCanvasInteraction({ type: 'mousedown', clientX: e.clientX, clientY: e.clientY, shiftKey: false, button: 0 });
        }
        if (pts.size === 0) g = null;
        else if (pts.size === 1) startPan([...pts.values()][0], true);   // после щипка оставшийся палец просто двигает карту
    }
    map.addEventListener('pointerup', end);
    map.addEventListener('pointercancel', end);
    map.addEventListener('wheel', () => { flyAnim = null; }, { passive: true });
})();
