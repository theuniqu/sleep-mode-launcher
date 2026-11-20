/* 3D-предпросмотр скина на CSS (без WebGL, почти не ест память). Скин 64x64, новый формат. */
const U = 8; // пикселей экрана на 1 пиксель текстуры
// part: [ox, oy] начало блока в текстуре, [w,h,d] размеры, [cx,cy] центр в модели
const PARTS = [
  { t: [0, 0],   s: [8, 8, 8],  c: [0, -10], k: 'head', pv: 4 },   // голова
  { t: [16, 16], s: [8, 12, 4], c: [0, 0], k: 'body', pv: 0 },     // тело
  { t: [40, 16], s: [4, 12, 4], c: [-6, 0], k: 'ra', pv: -6 },    // правая рука
  { t: [32, 48], s: [4, 12, 4], c: [6, 0], k: 'la', pv: -6 },     // левая рука
  { t: [0, 16],  s: [4, 12, 4], c: [-2, 12], k: 'rl', pv: -6 },   // правая нога
  { t: [16, 48], s: [4, 12, 4], c: [2, 12], k: 'll', pv: -6 }     // левая нога
];
// внешний слой скина (волосы/шапка, куртка, рукава, штаны) — чуть больше основного
const OVERLAYS = [
  { t: [32, 0],  s: [8, 8, 8],  c: [0, -10], k: 'head', pv: 4 },
  { t: [16, 32], s: [8, 12, 4], c: [0, 0], k: 'body', pv: 0 },
  { t: [40, 32], s: [4, 12, 4], c: [-6, 0], k: 'ra', pv: -6 },
  { t: [48, 48], s: [4, 12, 4], c: [6, 0], k: 'la', pv: -6 },
  { t: [0, 32],  s: [4, 12, 4], c: [-2, 12], k: 'rl', pv: -6 },
  { t: [0, 48],  s: [4, 12, 4], c: [2, 12], k: 'll', pv: -6 }
];
// яркость граней: перед, зад, правая, левая, верх, низ — объём читается как при освещении сверху-спереди
const SHADE = [1.0, 0.9, 0.8, 0.93, 1.1, 0.68];

const SKIN_PRESETS = [
  { id: 'preset:steve', name: 'Стив', c: { skin: '#b98868', hair: '#5b3d25', shirt: '#2fb5c4', pants: '#3a3f9e', shoes: '#707070', eye: '#4a3c88' } },
];
const presetSkin = (id) => { const p = SKIN_PRESETS.find(x => x.id === id) || SKIN_PRESETS[0]; return defaultSkin(p.c, !!p.slim); };

function defaultSkin(c = SKIN_PRESETS[0].c, slim = false) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const x = cv.getContext('2d');
  const box = (t, s, col) => { const [ox, oy] = t, [w, h, d] = s; x.fillStyle = col; x.fillRect(ox, oy, 2 * d + 2 * w, d + h); };
  box([0, 0], [8, 8, 8], c.skin);
  x.fillStyle = c.hair; x.fillRect(8, 0, 8, 2); x.fillRect(0, 8, 32, 2); x.fillRect(8, 8, 8, 2); x.fillRect(8, 8, 1, 3); x.fillRect(15, 8, 1, 3); x.fillRect(24, 8, 8, 8);
  x.fillStyle = '#fff'; x.fillRect(9, 12, 2, 1); x.fillRect(13, 12, 2, 1);
  x.fillStyle = c.eye; x.fillRect(10, 12, 1, 1); x.fillRect(13, 12, 1, 1);
  x.fillStyle = '#8a5a3c'; x.fillRect(11, 14, 2, 1); x.fillStyle = '#6a3f2c'; x.fillRect(10, 15, 4, 1);
  box([16, 16], [8, 12, 4], c.shirt);
  const aw = slim ? 3 : 4; // ширина руки: 4 px (классика) или 3 px (тонкие руки)
  box([40, 16], [aw, 12, 4], c.skin); x.fillStyle = c.shirt; x.fillRect(44, 20, aw, 4); x.fillRect(40, 20, 8 + 2 * aw, 4);
  box([32, 48], [aw, 12, 4], c.skin); x.fillStyle = c.shirt; x.fillRect(36, 52, aw, 4); x.fillRect(32, 52, 8 + 2 * aw, 4);
  box([0, 16], [4, 12, 4], c.pants); box([16, 48], [4, 12, 4], c.pants);
  x.fillStyle = c.shoes; x.fillRect(4, 31, 4, 1); x.fillRect(0, 30, 16, 2); x.fillRect(20, 63, 4, 1); x.fillRect(16, 62, 16, 2);
  return cv.toDataURL();
}

// Старые скины 64×32 приводятся к 64×64: левые рука и нога — зеркальные копии правых (по граням, как делает сама игра).
function normalizeSkin(img) {
  if (img.height !== 32) return img;
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const x = cv.getContext('2d'); x.imageSmoothingEnabled = false; x.drawImage(img, 0, 0);
  const flip = (sx, sy, w, h, dx, dy) => { x.save(); x.translate(dx + w, dy); x.scale(-1, 1); x.drawImage(img, sx, sy, w, h, 0, 0, w, h); x.restore(); };
  const limb = (ox, oy, nx, ny) => { // граница блока 4×12×4
    flip(ox + 4, oy, 4, 4, nx + 4, ny); flip(ox + 8, oy, 4, 4, nx + 8, ny);        // верх, низ
    flip(ox, oy + 4, 4, 12, nx + 8, ny + 4); flip(ox + 4, oy + 4, 4, 12, nx + 4, ny + 4); // правая → левая, перед
    flip(ox + 8, oy + 4, 4, 12, nx, ny + 4); flip(ox + 12, oy + 4, 4, 12, nx + 12, ny + 4); // левая → правая, зад
  };
  limb(0, 16, 16, 48); limb(40, 16, 32, 48);
  return cv;
}

// Миниатюра: лицо с наложенным слоем волос (для списков).
function skinHead(src, size = 48) {
  return new Promise(res => {
    const img = new Image(); img.onload = () => {
      const s = normalizeSkin(img), cv = document.createElement('canvas'); cv.width = cv.height = size;
      const x = cv.getContext('2d'); x.imageSmoothingEnabled = false;
      x.drawImage(s, 8, 8, 8, 8, 0, 0, size, size); x.drawImage(s, 40, 8, 8, 8, 0, 0, size, size); res(cv.toDataURL());
    }; img.onerror = () => res(''); img.src = src || defaultSkin();
  });
}

// Возвращает dataURL фрагмента текстуры; для полностью прозрачного фрагмента (skipEmpty) — null.
function faceURL(img, sx, sy, w, h, skipEmpty, shade = 1) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: !!skipEmpty }); x.imageSmoothingEnabled = false;
  x.drawImage(img, sx, sy, w, h, 0, 0, w, h);
  if (skipEmpty) { const d = x.getImageData(0, 0, w, h).data; let any = false; for (let i = 3; i < d.length; i += 4) if (d[i] > 8) { any = true; break; } if (!any) return null; }
  if (shade !== 1) { x.globalCompositeOperation = 'source-atop'; x.fillStyle = shade < 1 ? `rgba(0,0,0,${(1 - shade).toFixed(3)})` : `rgba(255,255,255,${Math.min(.5, (shade - 1) * .8).toFixed(3)})`; x.fillRect(0, 0, w, h); } // тень грани запекается в текстуру (без CSS-фильтров)
  return c.toDataURL();
}

function addPart(root, img, p, inflate, overlay, slim) {
  const arm = p.k === 'ra' || p.k === 'la';
  const [ox, oy] = p.t, [w, h, d] = arm && slim ? [3, p.s[1], p.s[2]] : p.s;
  if (arm && slim) p = { ...p, c: [p.c[0] + (p.c[0] < 0 ? 0.5 : -0.5), p.c[1]] }; // тонкая рука ближе к телу
  const W = w + 2 * inflate, H = h + 2 * inflate, D = d + 2 * inflate;
  const part = document.createElement('div');
  part.className = 'part' + (overlay ? ' over' : '');
  part.dataset.k = p.k; part.dataset.cx = p.c[0] * U; part.dataset.cy = p.c[1] * U;
  part.style.transformOrigin = `0px ${p.pv * U}px 0px`;
  part.style.transform = `translate3d(${p.c[0] * U}px, ${p.c[1] * U}px, 0)`;
  // грань: [sx, sy, w, h (в текстуре), размеры на экране, transform]
  const faces = [
    [ox + d, oy + d, w, h, W, H, `translateZ(${D * U / 2}px)`],                            // перед
    [ox + 2 * d + w, oy + d, w, h, W, H, `rotateY(180deg) translateZ(${D * U / 2}px)`],    // зад
    [ox, oy + d, d, h, D, H, `rotateY(-90deg) translateZ(${W * U / 2}px)`],                // правая
    [ox + d + w, oy + d, d, h, D, H, `rotateY(90deg) translateZ(${W * U / 2}px)`],         // левая
    [ox + d, oy, w, d, W, D, `rotateX(90deg) translateZ(${H * U / 2}px)`],                 // верх
    [ox + d + w, oy, w, d, W, D, `rotateX(-90deg) translateZ(${H * U / 2}px)`]             // низ
  ];
  let n = 0;
  faces.forEach(([sx, sy, fw, fh, sw, sh, tr], i) => {
    const url = faceURL(img, sx, sy, fw, fh, overlay, SHADE[i]); if (!url) return;
    const f = document.createElement('div');
    f.className = 'face';
    f.style.width = sw * U + 'px'; f.style.height = sh * U + 'px';
    f.style.left = -sw * U / 2 + 'px'; f.style.top = -sh * U / 2 + 'px';
    f.style.backgroundImage = `url(${url})`;
    f.style.transform = tr;
    part.appendChild(f); n++;
  });
  if (n) root.appendChild(part);
}

function buildModel(root, img, slim) {
  root.innerHTML = '';
  for (const p of PARTS) addPart(root, img, p, 0, false, slim);
  for (const p of OVERLAYS) addPart(root, img, p, 0.5, true, slim);
}

// Автоопределение «тонких рук»: у них нет 4-го столбца текстуры руки (x=55), у классики он закрашен.
function detectSlim(img) {
  try { const s = normalizeSkin(img), cv = document.createElement('canvas'); cv.width = cv.height = 64; const x = cv.getContext('2d', { willReadFrequently: true }); x.drawImage(s, 0, 0); return x.getImageData(55, 24, 1, 1).data[3] === 0 && x.getImageData(54, 24, 1, 1).data[3] === 0; } catch { return false; }
}

// Лёгкая «живая» поза: руки и ноги качаются в противофазе, голова чуть поворачивается, тело «дышит».
function animateModel(model, t) {
  const ph = t * 0.0016, sw = Math.sin(ph), bob = Math.sin(ph * 2) * 0.7;
  const rot = { ra: ['X', sw * 9], la: ['X', -sw * 9], rl: ['X', -sw * 6], ll: ['X', sw * 6], head: ['Y', Math.sin(ph * 0.5) * 9], body: ['X', 0] };
  for (const part of model.children) {
    const r = rot[part.dataset.k]; if (!r) continue;
    part.style.transform = `translate3d(${part.dataset.cx}px, ${+part.dataset.cy + (part.dataset.k === 'rl' || part.dataset.k === 'll' ? 0 : bob)}px, 0) rotate${r[0]}(${r[1]}deg)`;
  }
}

function initSkinViewer(stage, model, dataUrl, slim) {
  let yaw = -28, pitch = -8, drag = null, auto = true, raf = 0, last = 0, paused = false;
  const apply = () => { model.style.transform = `rotateX(${pitch}deg) rotateY(${yaw}deg)`; };
  let frameAt = 0, dirty = false;
  const tick = (t) => {
    if (dead) return; raf = requestAnimationFrame(tick);
    if (dirty) { dirty = false; apply(); } // поворот мышью применяем раз в кадр, а не на каждое событие
    if (document.hidden || !stage.isConnected || document.body.classList.contains('lowfx')) { last = t; return; } // экономный режим: модель неподвижна
    if (t - frameAt < 33) return; frameAt = t; // не чаще ~30 кадров в секунду
    if (auto && !paused) { yaw += (t - last) * 0.018; apply(); } last = t; animateModel(model, t);
  };
  stage.addEventListener('pointerenter', () => { paused = true; }); stage.addEventListener('pointerleave', () => { paused = false; });
  stage.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, yaw, pitch }; auto = false; stage.setPointerCapture(e.pointerId); });
  stage.addEventListener('pointermove', e => { if (!drag) return; yaw = drag.yaw + (e.clientX - drag.x) * 0.6; pitch = Math.max(-40, Math.min(40, drag.pitch - (e.clientY - drag.y) * 0.4)); dirty = true; });
  stage.addEventListener('pointerup', () => { drag = null; setTimeout(() => { if (!drag) auto = true; }, 2500); });
  const img = new Image();
  const set = (url, slim) => new Promise(res => { img.onload = () => { buildModel(model, normalizeSkin(img), slim === undefined ? detectSlim(img) : !!slim); res(); }; img.src = url || defaultSkin(); });
  let dead = false;
  const onVis = () => { last = performance.now(); };
  document.addEventListener('visibilitychange', onVis);
  const handle = { set, pose(y, p, resume) { yaw = y; pitch = p; auto = !!resume; apply(); }, destroy() { dead = true; cancelAnimationFrame(raf); document.removeEventListener('visibilitychange', onVis); } };
  set(dataUrl, slim).then(() => { if (dead) return; apply(); raf = requestAnimationFrame(tick); });
  return handle;
}
