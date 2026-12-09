// ============================================================
//  КАМЕРА КАРТЫ
//  Карта - это "мир" из клеток по CELL_SIZE пикселей. Камера смотрит на него
//  через cam.x / cam.y (левый верхний угол вида в мировых координатах) и cam.zoom.
//
//  Управление:
//    ЛКМ (зажать и тянуть) - панорамирование. Обычный клик без движения работает как раньше.
//    Колесо мыши           - приближение / отдаление к точке под курсором.
//    СКМ или ПКМ           - панорамирование (в том числе когда ГМ рисует сетку кистью на ЛКМ).
//    Кнопки в левом верхнем углу: - + и ⌖ (показать всю карту).
//
//  Этот файл подключается ДО основного скрипта app.html, поэтому здесь нельзя
//  обращаться к переменным app.html на этапе загрузки - только внутри функций.
// ============================================================
const cam = { x: 0, y: 0, zoom: 1 };
const ZOOM_MIN = 0.1;
const ZOOM_MAX = 4;
let viewW = 0;      // ширина окна просмотра карты (CSS-пиксели)
let viewH = 0;      // высота окна просмотра карты
let dpr = 1;        // плотность пикселей экрана (чтобы на Retina всё было чётким)
let lastFitKey = ''; // запоминаем размер сетки, чтобы не сбрасывать камеру при каждом обновлении карты
let cameraReady = false; // станет true, когда основной скрипт получил карту от сервера (до этого рисовать нечего)

// --- Перерисовка не чаще одного раза за кадр (плавное перетаскивание) ---
let redrawPending = false;
function requestRedraw() {
    if (redrawPending) return;
    redrawPending = true;
    requestAnimationFrame(() => { redrawPending = false; drawMap(); });
}

function mapCanvasEl() { return document.getElementById('battle-map'); }

// Подгоняем размер холста под окно просмотра
function measureViewport() {
    const vp = document.getElementById('map-viewport');
    if (!vp) return;
    viewW = vp.clientWidth;
    viewH = vp.clientHeight;
    dpr = window.devicePixelRatio || 1;
    const bw = Math.max(1, Math.round(viewW * dpr));
    const bh = Math.max(1, Math.round(viewH * dpr));
    const c = mapCanvasEl();
    if (c.width !== bw || c.height !== bh) { c.width = bw; c.height = bh; }
}

function resizeCanvasToViewport() {
    measureViewport();
    clampCamera();
    requestRedraw();
}

// Не даём унести карту слишком далеко: край карты можно довести максимум до центра экрана
function clampCamera() {
    const W = GRID_SIZE * CELL_SIZE;
    const vw = viewW / cam.zoom, vh = viewH / cam.zoom;
    cam.x = Math.min(Math.max(cam.x, -vw * 0.5), W - vw * 0.5);
    cam.y = Math.min(Math.max(cam.y, -vh * 0.5), W - vh * 0.5);
}

// Показать всю карту по центру (не увеличивая сверх 100%)
function fitCamera() {
    measureViewport();
    const W = GRID_SIZE * CELL_SIZE;
    if (!viewW || !viewH || !W) return;
    const pad = 32;
    const z = Math.min((viewW - pad * 2) / W, (viewH - pad * 2) / W);
    cam.zoom = Math.max(ZOOM_MIN, Math.min(1, z));
    cam.x = W / 2 - viewW / cam.zoom / 2;
    cam.y = W / 2 - viewH / cam.zoom / 2;
    clampCamera();
    syncZoomUI();
    requestRedraw();
}

// Приблизить / отдалить, оставляя точку (px, py) окна просмотра на месте
function zoomAtViewPoint(px, py, factor) {
    const oldZ = cam.zoom;
    const newZ = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, oldZ * factor));
    if (newZ === oldZ) return;
    const wx = cam.x + px / oldZ, wy = cam.y + py / oldZ;
    cam.zoom = newZ;
    cam.x = wx - px / newZ;
    cam.y = wy - py / newZ;
    clampCamera();
    syncZoomUI();
    requestRedraw();
}

// Экранные координаты -> мировые -> клетка
function screenToWorld(clientX, clientY) {
    const r = mapCanvasEl().getBoundingClientRect();
    return { x: (clientX - r.left) / cam.zoom + cam.x, y: (clientY - r.top) / cam.zoom + cam.y };
}
function screenToCell(clientX, clientY) {
    const w = screenToWorld(clientX, clientY);
    return { x: Math.floor(w.x / CELL_SIZE), y: Math.floor(w.y / CELL_SIZE) };
}

// Какие клетки сейчас видны на экране (рисуем только их)
function visibleCellRange() {
    return {
        x0: Math.max(0, Math.floor(cam.x / CELL_SIZE)),
        y0: Math.max(0, Math.floor(cam.y / CELL_SIZE)),
        x1: Math.min(GRID_SIZE - 1, Math.ceil((cam.x + viewW / cam.zoom) / CELL_SIZE)),
        y1: Math.min(GRID_SIZE - 1, Math.ceil((cam.y + viewH / cam.zoom) / CELL_SIZE))
    };
}

// ------------------------------------------------------------
//  Мышь
// ------------------------------------------------------------
(function setupCameraControls() {
    const map = mapCanvasEl();
    const PAN_THRESHOLD = 5;   // сдвиг мыши (px), после которого клик считается перетаскиванием
    let pan = null;            // состояние текущего перетаскивания

    // Режим "Рисование сетки" у ГМа: ЛКМ рисует, поэтому тянуть карту нужно СКМ/ПКМ
    function isPaintMode() {
        const sel = document.getElementById('mode-select');
        return typeof isEffectiveGM === 'function' && isEffectiveGM() && sel && sel.value === 'paint';
    }

    map.addEventListener('contextmenu', (e) => e.preventDefault());

    map.addEventListener('mousedown', (e) => {
        if (Date.now() - lastTouchTime < 800) return;   // "эхо" мыши после касания пальцем игнорируем
        if (!cameraReady || !localGrid || localGrid.length === 0) return;
        if (e.button === 0 && isPaintMode() && !isSpawning) {
            isDrawing = true;
            handleCanvasInteraction(e);       // кисть, как и раньше
            return;
        }
        if (e.button === 0 || e.button === 1 || e.button === 2) {
            pan = { sx: e.clientX, sy: e.clientY, cx: cam.x, cy: cam.y, moved: false, button: e.button };
            if (e.button !== 0) e.preventDefault();   // убираем автоскролл СКМ
        }
    });

    window.addEventListener('mousemove', (e) => {
        if (!pan) return;
        const dx = e.clientX - pan.sx, dy = e.clientY - pan.sy;
        if (!pan.moved && Math.hypot(dx, dy) > PAN_THRESHOLD) {
            pan.moved = true;
            map.classList.add('panning');
        }
        if (pan.moved) {
            cam.x = pan.cx - dx / cam.zoom;
            cam.y = pan.cy - dy / cam.zoom;
            clampCamera();
            requestRedraw();
        }
    });

    map.addEventListener('mousemove', (e) => {
        if (pan) return;
        const c = screenToCell(e.clientX, e.clientY);
        if (!hoverCell || hoverCell.x !== c.x || hoverCell.y !== c.y) {
            hoverCell = c;
            requestRedraw();
        }
        if (isDrawing) handleCanvasInteraction(e);   // рисование кистью с зажатой ЛКМ
    });

    map.addEventListener('mouseout', () => {
        hoverCell = null;
        if (!pan) requestRedraw();
    });

    function endPan() {
        const wasPan = pan;
        pan = null;
        map.classList.remove('panning');
        return wasPan;
    }

    window.addEventListener('mouseup', (e) => {
        const finished = endPan();
        // Движения не было - это обычный клик: выделение, ход, атака и т.д. (как раньше при нажатии)
        if (finished && !finished.moved && finished.button === 0) {
            handleCanvasInteraction({ type: 'mousedown', clientX: e.clientX, clientY: e.clientY, shiftKey: e.shiftKey, button: 0 });
        }
        isDrawing = false;
        lastPaintedCell = { x: -1, y: -1 };
    });

    window.addEventListener('blur', () => { endPan(); isDrawing = false; });

    // Колесо: зум к точке под курсором
    map.addEventListener('wheel', (e) => {
        e.preventDefault();
        let dy = e.deltaY;
        if (e.deltaMode === 1) dy *= 33;        // прокрутка "строками" (Firefox)
        else if (e.deltaMode === 2) dy *= 400;
        dy = Math.max(-300, Math.min(300, dy));
        const r = map.getBoundingClientRect();
        zoomAtViewPoint(e.clientX - r.left, e.clientY - r.top, Math.exp(-dy * 0.0015));
    }, { passive: false });

    // Размер окна просмотра меняется (окно браузера, скрытие журнала и т.п.)
    const vp = document.getElementById('map-viewport');
    if (vp && typeof ResizeObserver !== 'undefined') {
        new ResizeObserver(() => { if (cameraReady) resizeCanvasToViewport(); }).observe(vp);
    }
    measureViewport();
})();
