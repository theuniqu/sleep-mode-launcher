import io, re
def rw(p, pairs):
    s = io.open(p, encoding='utf-8').read()
    for a, b in pairs:
        assert a in s, (p, a[:80])
        s = s.replace(a, b, 1)
    io.open(p, 'w', encoding='utf-8').write(s)

# ================= skin.js: тонкие руки (Alex) =================
rw('src/renderer/skin.js', [
 # пресет Алекс — тонкие руки
 ("{ id: 'preset:alex', name: 'Алекс', c: {", "{ id: 'preset:alex', name: 'Алекс', slim: true, c: {"),
 ("const presetSkin = (id) => defaultSkin((SKIN_PRESETS.find(p => p.id === id) || SKIN_PRESETS[0]).c);",
  "const presetSkin = (id) => { const p = SKIN_PRESETS.find(x => x.id === id) || SKIN_PRESETS[0]; return defaultSkin(p.c, !!p.slim); };"),
 ("function defaultSkin(c = SKIN_PRESETS[0].c) {", "function defaultSkin(c = SKIN_PRESETS[0].c, slim = false) {"),
 ("  box([40, 16], [4, 12, 4], c.skin); x.fillStyle = c.shirt; x.fillRect(44, 20, 4, 4); x.fillRect(40, 20, 16, 4);\n  box([32, 48], [4, 12, 4], c.skin); x.fillStyle = c.shirt; x.fillRect(36, 52, 4, 4); x.fillRect(32, 52, 16, 4);",
  "  const aw = slim ? 3 : 4; // ширина руки: 4 px (классика) или 3 px (тонкие руки)\n  box([40, 16], [aw, 12, 4], c.skin); x.fillStyle = c.shirt; x.fillRect(44, 20, aw, 4); x.fillRect(40, 20, 8 + 2 * aw, 4);\n  box([32, 48], [aw, 12, 4], c.skin); x.fillStyle = c.shirt; x.fillRect(36, 52, aw, 4); x.fillRect(32, 52, 8 + 2 * aw, 4);"),
 # геометрия рук в модели
 ("function addPart(root, img, p, inflate, overlay) {\n  const [ox, oy] = p.t, [w, h, d] = p.s;",
  "function addPart(root, img, p, inflate, overlay, slim) {\n  const arm = p.k === 'ra' || p.k === 'la';\n  const [ox, oy] = p.t, [w, h, d] = arm && slim ? [3, p.s[1], p.s[2]] : p.s;\n  if (arm && slim) p = { ...p, c: [p.c[0] + (p.c[0] < 0 ? 0.5 : -0.5), p.c[1]] }; // тонкая рука ближе к телу"),
 ("function buildModel(root, img) {\n  root.innerHTML = '';\n  for (const p of PARTS) addPart(root, img, p, 0, false);\n  for (const p of OVERLAYS) addPart(root, img, p, 0.5, true);\n}",
  "function buildModel(root, img, slim) {\n  root.innerHTML = '';\n  for (const p of PARTS) addPart(root, img, p, 0, false, slim);\n  for (const p of OVERLAYS) addPart(root, img, p, 0.5, true, slim);\n}\n\n// Автоопределение «тонких рук»: у них нет 4-го столбца текстуры руки (x=55), у классики он закрашен.\nfunction detectSlim(img) {\n  try { const s = normalizeSkin(img), cv = document.createElement('canvas'); cv.width = cv.height = 64; const x = cv.getContext('2d', { willReadFrequently: true }); x.drawImage(s, 0, 0); return x.getImageData(55, 24, 1, 1).data[3] === 0 && x.getImageData(54, 24, 1, 1).data[3] === 0; } catch { return false; }\n}"),
 # viewer: set(url, slim)
 ("  const set = (url) => new Promise(res => { img.onload = () => { buildModel(model, normalizeSkin(img)); res(); }; img.src = url || defaultSkin(); });",
  "  const set = (url, slim) => new Promise(res => { img.onload = () => { buildModel(model, normalizeSkin(img), slim === undefined ? detectSlim(img) : !!slim); res(); }; img.src = url || defaultSkin(); });"),
 ("function initSkinViewer(stage, model, dataUrl) {", "function initSkinViewer(stage, model, dataUrl, slim) {"),
 ("  set(dataUrl).then(() => { if (dead) return; apply(); raf = requestAnimationFrame(tick); });", "  set(dataUrl, slim).then(() => { if (dead) return; apply(); raf = requestAnimationFrame(tick); });"),
])

# ================= ipc: модель руки в библиотеке =================
rw('src/main/ipc.js', [
 ("  handle('skins:add', (name, data) => {", "  handle('skins:add', (name, data, slim) => {"),
 ("const rec = { id: crypto.randomUUID(), name: String(name || 'Скин').replace(/\\.png$/i, '').trim().slice(0, 24) || 'Скин', data };", "const rec = { id: crypto.randomUUID(), name: String(name || 'Скин').replace(/\\.png$/i, '').trim().slice(0, 24) || 'Скин', data, slim: !!slim };"),
 ("  handle('skins:rename',", "  handle('skins:model', (id, slim) => store.skins.write(store.skins.read().map(s => s.id === id ? { ...s, slim: !!slim } : s)));\n  handle('skins:rename',"),
 ("    return { ok: true, name: nick, data: 'data:image/png;base64,' + buf.toString('base64') };", "    return { ok: true, name: nick, slim: !!(tex.SKIN.metadata && tex.SKIN.metadata.model === 'slim'), data: 'data:image/png;base64,' + buf.toString('base64') };"),
])
rw('src/main/preload.js', [("'skins:rename',", "'skins:rename', 'skins:model',")])

# ================= core.js: модель текущего скина, ровные ползунки =================
rw('src/renderer/core.js', [
 ("const currentSkinData = () => skinDataById(currentSkinId()) || SML.S.skinData || null;",
  "const currentSkinData = () => skinDataById(currentSkinId()) || SML.S.skinData || null;\nfunction skinSlimById(id) { if (!id) return undefined; if (id.startsWith('preset:')) return !!(SKIN_PRESETS.find(p => p.id === id) || {}).slim; const s = (SML.skins || []).find(x => x.id === id); return s ? !!s.slim : undefined; }\nconst currentSkinSlim = () => skinSlimById(currentSkinId());\n// Заливка ползунка: доля пройденного пути в CSS-переменной --p\nconst syncRanges = (root = document) => $$('input[type=range]', root).forEach(i => i.style.setProperty('--p', ((i.value - i.min) / ((i.max - i.min) || 1) * 100) + '%'));\ndocument.addEventListener('input', (e) => { if (e.target && e.target.type === 'range') syncRanges(e.target.parentNode); });"),
])
for p in ['src/renderer/pages/home.js', 'src/renderer/pages/accounts.js']:
    s = io.open(p, encoding='utf-8').read()
    s = s.replace("currentSkinData());", "currentSkinData(), currentSkinSlim());")
    s = s.replace("this.skin && this.skin.set(d)", "this.skin && this.skin.set(d, currentSkinSlim())")
    io.open(p, 'w', encoding='utf-8').write(s)

# ================= ui.js: тосты, выбор скина с 3D-предпросмотром, проверка загрузчика =================
s = io.open('src/renderer/ui.js', encoding='utf-8').read()
a = s.index('function toast(')
b = s.index('/* ---- модальное окно ---- */')
s = s[:a] + r'''// Уведомления: одинаковые не множатся (таймер перезапускается), максимум 3, по наведению пауза, закрываются по клику и крестику.
function toast(msg, type = 'info', ms) {
  const box = $('#toasts'); msg = String(msg); const key = type + '|' + msg;
  const life = ms || Math.min(10000, Math.max(type === 'err' ? 5000 : 3000, 1800 + msg.length * 45));
  let el = [...box.children].find(c => c.dataset.key === key && !c.classList.contains('out'));
  const arm = (t) => { clearTimeout(el._t); el._t = setTimeout(() => dismiss(el), t); };
  const dismiss = (e) => { if (!e || e.classList.contains('out')) return; clearTimeout(e._t); e.classList.add('out'); setTimeout(() => e.remove(), 260); };
  if (el) { el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); arm(life); return; }
  el = document.createElement('div'); el.className = 'toast ' + type; el.dataset.key = key;
  el.innerHTML = `<span class="tmsg"></span><button class="tx" aria-label="Закрыть">×</button>`; $('.tmsg', el).textContent = msg;
  el.addEventListener('click', () => dismiss(el));
  el.addEventListener('mouseenter', () => clearTimeout(el._t)); el.addEventListener('mouseleave', () => arm(1800));
  box.appendChild(el);
  const live = [...box.children].filter(c => !c.classList.contains('out')); while (live.length > 3) dismiss(live.shift());
  arm(life);
}

''' + s[b:]
io.open('src/renderer/ui.js', 'w', encoding='utf-8').write(s)
print('part1 ok')
