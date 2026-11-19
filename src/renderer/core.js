/* Ядро интерфейса: состояние, вызовы API, помощники, перевод, роутер. */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const api = (ch, ...a) => sml.call(ch, ...a);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const ICON = {
  home: 'M12 3l9 8h-2.5v9h-5v-6h-3v6h-5v-9H3z', grid: 'M4 5h6v6H4zm10 0h6v6h-6zM4 13h6v6H4zm10 0h6v6h-6z', cube: 'M12 3l8 4.5v9L12 21l-8-4.5v-9z',
  image: 'M9 4L7.6 6H5a2 2 0 00-2 2v10a2 2 0 002 2h14a2 2 0 002-2V8a2 2 0 00-2-2h-2.6L15 4zm3 5a4 4 0 110 8 4 4 0 010-8zm0 2a2 2 0 100 4 2 2 0 000-4z', 
  user: 'M12 4a4 4 0 100 8 4 4 0 000-8zM4 20c0-4 3.6-6 8-6s8 2 8 6z', gear: 'M12 8.5a3.5 3.5 0 100 7 3.5 3.5 0 000-7zM10.6 2h2.8l.5 2.6 1.9.8 2.2-1.5 2 2-1.5 2.2.8 1.9 2.5.5v2.8l-2.5.5-.8 1.9 1.5 2.2-2 2-2.2-1.5-1.9.8-.5 2.6h-2.8l-.5-2.6-1.9-.8-2.2 1.5-2-2 1.5-2.2-.8-1.9L2.2 12.8V10l2.5-.5.8-1.9L4 5.4l2-2 2.2 1.5 1.9-.8z',
  play: 'M8 5.5v13l11-6.5z', plus: 'M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z', search: 'M10 4a6 6 0 104.5 10l4.3 4.3 1.4-1.4-4.3-4.3A6 6 0 0010 4zm0 2a4 4 0 110 8 4 4 0 010-8z',
  star: 'M12 3l2.8 5.9 6.2.8-4.6 4.3 1.2 6.3L12 17.3 6.4 20.3l1.2-6.3L3 9.7l6.2-.8z', more: 'M5 10.5a1.5 1.5 0 100 3 1.5 1.5 0 000-3zm7 0a1.5 1.5 0 100 3 1.5 1.5 0 000-3zm7 0a1.5 1.5 0 100 3 1.5 1.5 0 000-3z',
  down: 'M7 10l5 5 5-5z', back: 'M15 5l-7 7 7 7 1.4-1.4L10.8 12l5.6-5.6z', refresh: 'M12 5a7 7 0 106.9 8h-2.1A5 5 0 1112 7v3l5-4-5-4z', trash: 'M6 7h12l-1 13H7zM9 3h6l1 2H8z', folder: 'M3 6h7l2 2h9v11H3z',
  download: 'M11 4h2v8.2l2.6-2.6L17 11l-5 5-5-5 1.4-1.4 2.6 2.6zM5 18h14v2H5z', check: 'M9 16.2L4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z', edit: 'M4 17.3V20h2.7l8-8-2.7-2.7zM17.7 8.4l-2.1-2.1 1.3-1.3a1 1 0 011.4 0l.7.7a1 1 0 010 1.4z', stop: 'M6 6h12v12H6z'
};
const ic = (n, cls = '') => `<svg viewBox="0 0 24 24" class="${cls}"><path${n === 'image' ? ' fill-rule="evenodd"' : ''} d="${ICON[n]}"/></svg>`;

/* ---- перевод (частичный: навигация, заголовки, основные действия) ---- */
const I18N = {
  en: { 'Главная': 'Home', 'Сборки': 'Instances', 'Моды': 'Mods', 'Скриншоты': 'Screenshots', 'Что нового': 'News', 'Серверы': 'Servers', 'Аккаунты': 'Accounts', 'Настройки': 'Settings',
    'Играть': 'Play', 'Установить': 'Install', 'Обновить': 'Update', 'Остановить': 'Stop', 'Отмена': 'Cancel', 'Сохранить': 'Save', 'Удалить': 'Delete', 'Изменить': 'Edit', 'Новая сборка': 'New instance',
    'Поиск': 'Search', 'Подготовка': 'Preparing', 'Быстрый поиск': 'Quick search', 'Выбранная сборка': 'Selected instance', 'Недавние': 'Recent', 'Избранные': 'Favorites', 'Запущено сейчас': 'Running now',
    'Установка в…': 'Install to…',  'Добавить аккаунт': 'Add account',
    'Тема': 'Theme', 'Язык интерфейса': 'Interface language', 'Обои': 'Wallpaper', 'Акцентный цвет': 'Accent colour', 'Оперативная память': 'Memory (RAM)', 'Путь установки': 'Install path', 'Обзор': 'Overview', 'Аккаунты': 'Accounts' }
};
const t = (s) => (SML.S.language === 'en' && I18N.en[s]) || s;

/* ---- состояние ---- */
const SML = {
  S: {}, instances: [], versions: [], latest: null, versionsOk: null,
  acc: { list: [], active: null },
  game: { state: 'idle', instanceId: null, pct: 0, p: null },
  pages: {}, current: null, params: {}, hist: [], listeners: {}
};
/* ---- скины ---- */
async function loadSkins() { const r = await api('skins:list'); SML.skins = Array.isArray(r) ? r : []; }
const currentSkinId = () => { const a = typeof activeAccount === 'function' ? activeAccount() : null; return (a && a.skinId) || SML.S.skinId || 'preset:steve'; };
function skinDataById(id) { if (!id) return null; if (id.startsWith('preset:')) return presetSkin(id); const s = (SML.skins || []).find(x => x.id === id); return s ? s.data : null; }
const currentSkinData = () => skinDataById(currentSkinId()) || SML.S.skinData || null;
function skinSlimById(id) { if (!id) return undefined; if (id.startsWith('preset:')) return !!(SKIN_PRESETS.find(p => p.id === id) || {}).slim; const s = (SML.skins || []).find(x => x.id === id); return s ? !!s.slim : undefined; }
const currentSkinSlim = () => skinSlimById(currentSkinId());
// Заливка ползунка: доля пройденного пути в CSS-переменной --p
const syncRanges = (root = document) => $$('input[type=range]', root).forEach(i => i.style.setProperty('--p', ((i.value - i.min) / ((i.max - i.min) || 1) * 100) + '%'));
document.addEventListener('input', (e) => { if (e.target && e.target.type === 'range') syncRanges(e.target.parentNode); });
async function applySkin(id) {
  const a = activeAccount();
  if (a) SML.acc = await api('acc:setSkin', a.id, id); else await saveSettings({ skinId: id });
  bus.emit('skin'); bus.emit('accounts');
}

const bus = {
  on(ev, fn) { (SML.listeners[ev] = SML.listeners[ev] || new Set()).add(fn); return () => SML.listeners[ev].delete(fn); },
  emit(ev, p) { [...(SML.listeners[ev] || [])].forEach(fn => { try { fn(p); } catch (e) { console.error(e); } }); } // копия: подписки, добавленные во время обработки, не вызываются в этом же цикле
};

async function saveSettings(patch) { SML.S = await api('settings:set', patch); bus.emit('settings', SML.S); return SML.S; }
async function loadInstances() { const r = await api('inst:list'); SML.instances = Array.isArray(r) ? r : []; bus.emit('instances'); return SML.instances; }
async function saveInstance(d) { const r = await api('inst:save', d); if (r && r.ok === false) throw new Error(r.error); SML.instances = r; bus.emit('instances'); return r; }
const instById = (id) => SML.instances.find(i => i.id === id) || null;
const LOADER_NAMES = { vanilla: 'Vanilla', fabric: 'Fabric', forge: 'Forge', neoforge: 'NeoForge', quilt: 'Quilt' };
const WALLPAPERS = ['night', 'dawn', 'nether', 'end', 'deep', 'taiga'];
const coverOf = (i) => `url('../../assets/wallpapers/${i && i.cover && WALLPAPERS.includes(i.cover) ? i.cover : (i ? WALLPAPERS[[...i.id].reduce((a, c) => a + c.charCodeAt(0), 0) % WALLPAPERS.length] : (WALLPAPERS.includes(SML.S && SML.S.wallpaper) ? SML.S.wallpaper : WALLPAPERS[0]))}.thumb.jpg')`;
const coverFull = (i) => coverOf(i).replace('.thumb.jpg', '.jpg');
const iconOf = (i) => `../../assets/icons/instances/${esc(i ? i.icon : 'cube')}.svg`;

/* ---- форматирование ---- */
const fmtBytes = (n) => n == null ? '—' : n >= 1073741824 ? (n / 1073741824).toFixed(2) + ' ГБ' : n >= 1048576 ? (n / 1048576).toFixed(n >= 1.05e8 ? 0 : 1) + ' МБ' : n >= 1024 ? (n / 1024).toFixed(0) + ' КБ' : n + ' Б';
const fmtGb = (mb) => (mb / 1024).toFixed(mb % 1024 ? 1 : 0).replace('.', ',') + ' ГБ';
const fmtNum = (n) => n >= 1e9 ? (n / 1e9).toFixed(1) + ' млрд' : n >= 1e6 ? (n / 1e6).toFixed(1) + ' млн' : n >= 1e3 ? (n / 1e3).toFixed(1) + ' тыс' : String(n || 0);
const fmtDate = (ts) => ts ? new Date(ts).toLocaleString('ru-RU', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
function ago(ts) {
  if (!ts) return 'не запускалась';
  const m = Math.floor((Date.now() - ts) / 60000);
  if (m < 1) return 'только что'; if (m < 60) return `${m} мин назад`;
  const h = Math.floor(m / 60); if (h < 24) return `${h} ч назад`;
  const d = Math.floor(h / 24); return d < 30 ? `${d} дн назад` : fmtDate(ts);
}
const fmtPlay = (ms) => { const m = Math.floor((ms || 0) / 60000); return m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч ${m % 60} мин`; };
const debounce = (fn, ms = 250) => { let h; return (...a) => { clearTimeout(h); h = setTimeout(() => fn(...a), ms); }; };

/* ---- роутер ---- */
function go(page, params = {}, { replace = false } = {}) {
  if (!SML.pages[page]) return;
  if (SML.current && !replace) SML.hist.push({ page: SML.current, params: SML.params });
  if (SML.hist.length > 30) SML.hist.shift();
  show(page, params);
}
function back() { const h = SML.hist.pop(); show(h ? h.page : 'home', h ? h.params : {}); }
function show(page, params = {}) {
  const prev = SML.pages[SML.current]; if (prev && prev.leave) prev.leave();
  SML.current = page; SML.params = params;
  const view = $('#view'); view.style.animation = 'none'; view.offsetHeight; view.style.animation = ''; // перезапуск анимации входа
  view.innerHTML = ''; view.scrollTop = 0;
  SML.pages[page].render(view, params);
  $$('#side .nav-item').forEach(n => n.classList.toggle('active', n.dataset.page === (SML.pages[page].nav || page)));
}
const rerender = () => { if (!SML.current) return; const pg = SML.pages[SML.current], v = $('#view'), st = v.scrollTop; if (pg.leave) pg.leave(); v.innerHTML = ''; pg.render(v, SML.params); v.scrollTop = st; }; // leave() снимает подписки предыдущей отрисовки

/* ---- запуск игры (общая логика для всех страниц) ---- */
async function targetOf(instId) {
  const inst = instId ? instById(instId) : null;
  return inst ? { versionId: inst.version, loader: inst.loader, instanceId: inst.id } : { versionId: SML.S.selectedVersion, loader: SML.S.selectedLoader || 'vanilla', instanceId: null };
}
const statusCache = new Map(); // ключ -> {state}
async function playStatus(tgt) {
  if (!tgt.versionId) return { state: 'install' };
  const k = tgt.loader + '-' + tgt.versionId;
  if (statusCache.has(k) && Date.now() - statusCache.get(k).t < 60000) return statusCache.get(k).v;
  const v = await api('game:status', { versionId: tgt.versionId, loader: tgt.loader });
  statusCache.set(k, { t: Date.now(), v }); return v;
}
async function launch(instId, extra = {}) {
  if (SML.game.state === 'running') return api('mc:stop');
  if (SML.game.state !== 'idle') return;
  if (!activeAccount()) { toast('Сначала войдите в аккаунт', 'err'); openAccountPicker(); return; }
  SML.game = { state: 'preparing', instanceId: instId || null, pct: 0, p: null }; bus.emit('game'); // сразу, до любых await: защита от двойного клика
  const tgt = await targetOf(instId);
  if (!tgt.versionId) { SML.game = { state: 'idle', instanceId: null, pct: 0, p: null }; bus.emit('game'); return toast('Сначала выберите версию', 'err'); }
  const r = await api('mc:play', { ...tgt, ...extra });
  statusCache.clear();
  if (!r.ok) { if (SML.game.state === 'preparing') SML.game = { state: 'idle', instanceId: null, pct: 0, p: null }; if (!r.cancelled && /^Уже идёт/.test(r.error)) toast(r.error, 'err'); } // остальные ошибки уже показаны событием mc:status
  bus.emit('game');
}
/* Обновление лаунчера: «Обновить» скачивает в фоне, потом кнопка «Перезапустить и обновить» ставит тихо и открывает новую версию. */
SML.upd = { state: 'idle', pct: 0, got: 0, total: 0, btn: null, label: '' };
const mbOf = (n) => (n / 1048576).toFixed(n > 1e8 ? 0 : 1).replace('.', ',');
function updPaint() {
  const u = SML.upd, b = u.btn; if (!b || !b.isConnected) return;
  b.disabled = u.state === 'busy' || u.state === 'applying';
  if (u.state === 'busy') { b.dataset.dl = '1'; b.style.setProperty('--p', u.pct + '%'); b.innerHTML = `<span class="spinner"></span> ${u.pct}% · ${mbOf(u.got)} из ${mbOf(u.total)} МБ`; }
  else { delete b.dataset.dl; b.innerHTML = u.state === 'applying' ? '<span class="spinner"></span> Устанавливаю…' : u.state === 'ready' ? 'Перезапустить и обновить' : u.label; }
}
sml.on('upd:progress', p => { Object.assign(SML.upd, { pct: p.pct, got: Math.max(0, p.got), total: p.total }); updPaint(); });
async function updateFlow(btn, idleLabel) {
  const u = SML.upd; u.btn = btn; u.label = idleLabel;
  if (u.state === 'ready') { u.state = 'applying'; updPaint(); let r; try { r = await api('upd:apply'); } catch (e) { r = { ok: false, error: e.message }; } if (r.ok === false) { u.state = 'idle'; updPaint(); toast(r.error, 'err', 7000); } return; }
  if (u.state === 'busy') return;
  u.state = 'busy'; u.pct = 0; u.got = 0; u.total = 0; updPaint();
  let r; try { r = await api('upd:download'); } catch (e) { r = { ok: false, error: e.message }; }
  if (r.ok === false) { u.state = 'idle'; updPaint(); return toast('Не удалось скачать обновление: ' + r.error, 'err', 8000); }
  u.state = 'ready'; updPaint(); toast('Обновление загружено. Нажмите «Перезапустить и обновить»', 'ok', 6000);
}
sml.on('mc:progress', p => { if (SML.game.state === 'preparing') { SML.game.pct = p.percent; SML.game.p = p; bus.emit('progress', p); } });
sml.on('mc:status', s => {
  if (s.state === 'preparing') SML.game = { state: 'preparing', instanceId: s.instanceId || null, pct: 0, p: null };
  else if (s.state === 'running') { SML.game = { state: 'running', instanceId: s.instanceId || null, pct: 100, p: null }; toast(`Minecraft запущен (Java ${s.java}${s.ram ? ', память ' + (s.ram / 1024).toFixed(1).replace('.', ',') + ' ГБ' : ''})`, 'ok'); if (s.ramNote) toast(s.ramNote, 'info', 9000); loadInstances(); }
  else if (s.state === 'exited') { SML.game = { state: 'idle', instanceId: null, pct: 0, p: null }; if (s.tail && s.tail.length) crashDialog(s); else toast(s.code === 0 || s.code === null ? 'Игра закрыта' : 'Игра завершилась с кодом ' + s.code, s.code ? 'err' : 'info'); loadInstances(); }
  else if (s.state === 'error') { SML.game = { state: 'idle', instanceId: null, pct: 0, p: null }; if (s.error !== 'Отменено') toast('Ошибка: ' + s.error, 'err'); }
  bus.emit('game', s);
});

// Состояние кнопки: {label, cls, pct, disabled}
function playButtonModel(instId, status) {
  const g = SML.game, mine = g.instanceId === (instId || null);
  if (g.state === 'preparing') return mine ? { label: `Подготовка — ${g.pct}%`, cls: '', pct: g.pct, off: true } : { label: 'Занято', cls: '', off: true };
  if (g.state === 'running') return mine ? { label: 'Остановить', cls: 'stop' } : { label: 'Игра запущена', cls: '', off: true };
  const st = status && status.state;
  if (st === 'update') return { label: 'Обновить', cls: 'update' };
  if (st === 'install') return { label: 'Установить', cls: '' };
  return { label: 'Играть', cls: '' };
}
