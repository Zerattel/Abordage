// ============================================================
//  Инструменты для картинок: окно подгонки аватара (двигать и приближать) и мелкие помощники.
//  Аватар всегда сохраняется квадратом 256x256 в формате WEBP - лёгким и одинаковым у всех.
// ============================================================
const ImageTools = (() => {
    const OUT = 256;

    function loadImage(src) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error('Не удалось открыть картинку'));
            img.src = src;
        });
    }
    const blobURL = (blob) => URL.createObjectURL(blob);
    function toBlob(canvas, type = 'image/webp', q = 0.9) {
        return new Promise((resolve) => canvas.toBlob((b) => resolve(b), type, q));
    }

    // Автоматическая подгонка: вырезаем квадрат по центру (для массового переноса)
    async function centerCropBlob(img) {
        const c = document.createElement('canvas'); c.width = c.height = OUT;
        const s = Math.max(OUT / img.naturalWidth, OUT / img.naturalHeight);
        const w = img.naturalWidth * s, h = img.naturalHeight * s;
        const g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
        g.drawImage(img, (OUT - w) / 2, (OUT - h) / 2, w, h);
        return toBlob(c);
    }

    // Окно: возвращает Blob (256x256) или null, если отменили
    function cropDialog({ src, title = 'Подгонка аватара' }) {
        return new Promise(async (resolve) => {
            let img;
            try { img = await loadImage(src); } catch (e) { App.ui.toast(e.message, 'err'); return resolve(null); }
            const S = 320;
            const stage = document.createElement('canvas'); stage.width = stage.height = S; stage.className = 'stage';
            const g = stage.getContext('2d');
            const minScale = Math.max(S / img.naturalWidth, S / img.naturalHeight);
            let scale = minScale, ox = (S - img.naturalWidth * scale) / 2, oy = (S - img.naturalHeight * scale) / 2;

            const slider = document.createElement('input'); slider.type = 'range'; slider.min = 0; slider.max = 100; slider.value = 0; slider.style.width = '100%';
            const mkPv = (cls, size) => { const c = document.createElement('canvas'); c.width = c.height = size; c.className = cls; c.style.width = c.style.height = size + 'px'; return c; };
            const pvCirc = mkPv('circ', 64), pvSqr = mkPv('sqr', 64), pvBig = mkPv('sqr', 112);

            const clamp = () => {
                ox = Math.min(0, Math.max(S - img.naturalWidth * scale, ox));
                oy = Math.min(0, Math.max(S - img.naturalHeight * scale, oy));
            };
            const paint = (ctx, size) => { const k = size / S; ctx.imageSmoothingQuality = 'high'; ctx.clearRect(0, 0, size, size); ctx.drawImage(img, ox * k, oy * k, img.naturalWidth * scale * k, img.naturalHeight * scale * k); };
            const redraw = () => {
                clamp();
                g.fillStyle = '#000'; g.fillRect(0, 0, S, S); paint(g, S);
                // затемняем всё, что не попадёт в круглую фишку на карте
                g.save(); g.fillStyle = 'rgba(0,0,0,0.55)'; g.beginPath(); g.rect(0, 0, S, S); g.arc(S / 2, S / 2, S / 2 - 2, 0, Math.PI * 2, true); g.fill('evenodd'); g.restore();
                g.strokeStyle = 'rgba(255,255,255,0.9)'; g.lineWidth = 2; g.beginPath(); g.arc(S / 2, S / 2, S / 2 - 2, 0, Math.PI * 2); g.stroke();
                [pvCirc, pvSqr, pvBig].forEach((c) => paint(c.getContext('2d'), c.width));
            };
            const setScaleAround = (ns, px, py) => {
                ns = Math.max(minScale, Math.min(minScale * 6, ns));
                const wx = (px - ox) / scale, wy = (py - oy) / scale;
                scale = ns; ox = px - wx * scale; oy = py - wy * scale;
                slider.value = Math.round(((scale - minScale) / (minScale * 5)) * 100); redraw();
            };
            slider.oninput = () => setScaleAround(minScale + (slider.value / 100) * minScale * 5, S / 2, S / 2);
            stage.addEventListener('wheel', (e) => { e.preventDefault(); const r = stage.getBoundingClientRect(); setScaleAround(scale * Math.exp(-e.deltaY * 0.0015), (e.clientX - r.left) * S / r.width, (e.clientY - r.top) * S / r.height); }, { passive: false });
            let drag = null;
            stage.addEventListener('pointerdown', (e) => { stage.setPointerCapture(e.pointerId); drag = { x: e.clientX, y: e.clientY, ox, oy }; stage.style.cursor = 'grabbing'; });
            stage.addEventListener('pointermove', (e) => { if (!drag) return; const r = stage.getBoundingClientRect(); ox = drag.ox + (e.clientX - drag.x) * S / r.width; oy = drag.oy + (e.clientY - drag.y) * S / r.height; redraw(); });
            const end = () => { drag = null; stage.style.cursor = 'grab'; };
            stage.addEventListener('pointerup', end); stage.addEventListener('pointercancel', end);

            const left = document.createElement('div'); left.style.cssText = 'display:flex;flex-direction:column;gap:8px;';
            const hint = document.createElement('div'); hint.className = 'hint'; hint.textContent = 'Тяните картинку мышью, колесо или ползунок — приближение. В кругу то, что увидят на карте.';
            left.append(stage, slider, hint);
            const right = document.createElement('div'); right.className = 'pv';
            const wrap = (label, node) => { const d = document.createElement('div'); d.style.cssText = 'display:flex;flex-direction:column;align-items:center;gap:4px;'; d.append(node, document.createTextNode(label)); return d; };
            right.append(wrap('Фишка на карте', pvCirc), wrap('Очередь', pvSqr), wrap('Плашка', pvBig));
            const body = document.createElement('div'); body.className = 'crop'; body.append(left, right);

            const m = App.ui.modal({
                title, content: body, width: 640,
                buttons: [
                    { text: 'Отмена', cls: 'ghost', run: () => { m.close(); resolve(null); } },
                    { text: 'Сохранить аватар', cls: 'go', run: async () => {
                        const out = document.createElement('canvas'); out.width = out.height = OUT; paint(out.getContext('2d'), OUT);
                        const blob = await toBlob(out); resolve(blob); m.close();
                    } }
                ],
                onClose: () => resolve(null)
            });
            redraw();
        });
    }
    return { loadImage, blobURL, toBlob, centerCropBlob, cropDialog, OUT };
})();
