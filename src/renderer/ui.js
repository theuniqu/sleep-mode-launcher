/* Переиспользуемые компоненты: toast, модальные окна, меню, выпадающие списки, подсказки, Spotlight, просмотр изображений. */
const layer = () => $('#layer');

// Уведомления: одинаковые не множатся (таймер перезапускается), максимум 3, по наведению пауза, закрываются по клику и крестику.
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

/* ---- модальное окно ---- */
function modal(html, { wide = false, onMount, dismiss = true } = {}) {
  const wrap = document.createElement('div'); wrap.className = 'modal';
  wrap.innerHTML = `<div class="sheet glass ${wide ? 'wide' : ''}">${html}</div>`;
  const close = (v) => { wrap.remove(); document.removeEventListener('keydown', onKey); if (wrap._resolve) wrap._resolve(v); };
  const onKey = (e) => { if (e.key === 'Escape' && dismiss) { e.stopPropagation(); close(null); } };
  wrap.addEventListener('mousedown', (e) => { if (e.target === wrap && dismiss) close(null); });
  document.addEventListener('keydown', onKey);
  layer().appendChild(wrap);
  const api2 = { el: wrap.firstChild, close, closed: new Promise(r => { wrap._resolve = r; }) };
  if (onMount) onMount(api2);
  return api2;
}
function confirmDialog({ title, text, confirm = 'Подтвердить', danger = false, extra = '' }) {
  return new Promise(resolve => {
    const m = modal(`<h3>${esc(title)}</h3><p>${text}</p>${extra}<div class="sheet-actions"><button class="btn" data-x="no">Отмена</button><button class="btn ${danger ? 'danger' : 'primary'}" data-x="yes">${esc(confirm)}</button></div>`, {
      onMount: (m) => { m.el.addEventListener('click', (e) => { const b = e.target.closest('[data-x]'); if (b) m.close(b.dataset.x === 'yes' ? { checked: !!$('input[data-extra]', m.el) && $('input[data-extra]', m.el).checked } : null); }); }
    });
    m.closed.then(v => resolve(v));
  });
}

/* ---- контекстное меню и выпадающие списки ---- */
let openMenu = null;
function closeMenu() { if (openMenu) { openMenu.remove(); openMenu = null; } }
document.addEventListener('mousedown', (e) => { if (openMenu && !openMenu.contains(e.target)) closeMenu(); }, true);
window.addEventListener('blur', closeMenu);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });

// items: [{label, icon, danger, selected, hr, onClick}]
function menu(x, y, items) {
  closeMenu();
  const el = document.createElement('div'); el.className = 'menu';
  el.innerHTML = items.map((it, i) => it.hr ? '<hr>' : `<button data-i="${i}" class="${it.danger ? 'danger' : ''} ${it.selected ? 'sel' : ''}">${it.icon ? ic(it.icon) : ''}<span>${esc(it.label)}</span></button>`).join('');
  layer().appendChild(el);
  const r = el.getBoundingClientRect();
  el.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + 'px';
  el.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + 'px';
  el.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; const it = items[+b.dataset.i]; closeMenu(); if (it && it.onClick) it.onClick(); });
  openMenu = el; return el;
}
// Кнопка-выпадающий список: возвращает HTML; значение читается из data-value, выбор — через onPick.
function dropdown(btn, options, value, onPick) {
  const cur = options.find(o => o.value === value) || options[0];
  btn.innerHTML = `<span>${esc(cur ? cur.label : '')}</span>${ic('down')}`; btn.dataset.value = cur ? cur.value : '';
  btn.onclick = (e) => {
    e.stopPropagation(); const r = btn.getBoundingClientRect();
    menu(r.left, r.bottom + 6, options.map(o => ({ label: o.label, selected: o.value === btn.dataset.value, onClick: () => { btn.dataset.value = o.value; btn.firstChild.textContent = o.label; onPick(o.value); } })));
  };
}

/* ---- подсказки ---- */
(function tips() {
  let el = null, timer = null;
  document.addEventListener('mouseover', (e) => {
    const n = e.target.closest('[data-tip]'); clearTimeout(timer); if (el) { el.remove(); el = null; }
    if (!n) return;
    timer = setTimeout(() => {
      el = document.createElement('div'); el.className = 'tip'; el.textContent = n.dataset.tip; document.body.appendChild(el);
      const r = n.getBoundingClientRect(), w = el.offsetWidth;
      el.style.left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 8)) + 'px'; el.style.top = (r.bottom + 8 > innerHeight - 40 ? r.top - 34 : r.bottom + 8) + 'px';
    }, 350);
  });
  document.addEventListener('mousedown', () => { clearTimeout(timer); if (el) { el.remove(); el = null; } });
})();

/* ---- Spotlight (Ctrl/Cmd+K) ---- */
function spotlight() {
  if ($('.spot')) return;
  const wrap = document.createElement('div'); wrap.className = 'spot';
  wrap.innerHTML = `<div class="box"><input placeholder="${t('Быстрый поиск')}: страницы, сборки, действия…" autofocus><div class="res"></div></div>`;
  layer().appendChild(wrap);
  const input = $('input', wrap), res = $('.res', wrap); let items = [], hl = 0;
  const close = () => wrap.remove();
  const all = () => {
    const pages = Object.entries(SML.pages).filter(([, p]) => p.title && !p.hidden).map(([id, p]) => ({ g: 'Страницы', label: t(p.title), icon: p.icon, hint: p.key ? 'Alt+' + p.key : '', run: () => go(id) }));
    const inst = SML.instances.flatMap(i => [
      { g: 'Сборки', label: i.name, hint: `${LOADER_NAMES[i.loader]} ${i.version}`, img: iconOf(i), run: () => go('instance', { id: i.id }) },
      { g: 'Сборки', label: `Запустить «${i.name}»`, hint: 'играть', img: iconOf(i), run: () => launch(i.id) }]);
    const act = [{ g: 'Действия', label: t('Новая сборка'), icon: 'plus', run: () => openCreateInstance() }, { g: 'Действия', label: 'Проверить версии Minecraft', icon: 'refresh', run: () => loadVersions(true) }];
    return [...pages, ...inst, ...act];
  };
  const draw = () => {
    const q = input.value.trim().toLowerCase();
    items = all().filter(x => !q || (x.label + ' ' + x.hint).toLowerCase().includes(q)).slice(0, 30); hl = Math.min(hl, Math.max(0, items.length - 1));
    let g = ''; res.innerHTML = items.map((x, i) => { const head = x.g !== g ? `<div class="grp">${x.g}</div>` : ''; g = x.g; return head + `<button data-i="${i}" class="${i === hl ? 'hl' : ''}">${x.img ? `<img src="${x.img}" width="22" height="22">` : ic(x.icon || 'search')}<span>${esc(x.label)}</span><small>${esc(x.hint || '')}</small></button>`; }).join('') || '<div class="grp">Ничего не найдено</div>';
    const h = $('button.hl', res); if (h) h.scrollIntoView({ block: 'nearest' });
  };
  input.addEventListener('input', () => { hl = 0; draw(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowDown') { hl = Math.min(items.length - 1, hl + 1); draw(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { hl = Math.max(0, hl - 1); draw(); e.preventDefault(); }
    else if (e.key === 'Enter' && items[hl]) { const x = items[hl]; close(); x.run(); }
  });
  res.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { const x = items[+b.dataset.i]; close(); x.run(); } });
  wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) close(); });
  draw(); input.focus();
}

/* ---- просмотр изображения ---- */
function lightbox({ get, count, index, actions }) {
  let i = index; const wrap = document.createElement('div'); wrap.className = 'lightbox';
  layer().appendChild(wrap);
  const close = () => { wrap.remove(); document.removeEventListener('keydown', key); };
  const key = (e) => { if (e.key === 'Escape') close(); if (e.key === 'ArrowRight') step(1); if (e.key === 'ArrowLeft') step(-1); };
  const step = (d) => { i = (i + d + count()) % count(); draw(); };
  async function draw() {
    const it = await get(i);
    wrap.innerHTML = `${count() > 1 ? '<button class="nav" style="left:20px" data-n="-1">‹</button><button class="nav" style="right:20px" data-n="1">›</button>' : ''}<img src="${it.src}"><div class="bar2"><span>${esc(it.caption)}</span>${actions.map((a, k) => `<button class="btn sm" data-a="${k}">${a.label}</button>`).join('')}<button class="btn sm" data-x>Закрыть</button></div>`;
  }
  wrap.addEventListener('click', async (e) => {
    const n = e.target.closest('[data-n]'); if (n) return step(+n.dataset.n);
    const a = e.target.closest('[data-a]'); if (a) { const r = await actions[+a.dataset.a].run(i); if (r === 'close') close(); else if (r === 'redraw') { if (!count()) close(); else { i = Math.min(i, count() - 1); draw(); } } return; }
    if (e.target.closest('[data-x]') || e.target === wrap) close();
  });
  document.addEventListener('keydown', key); draw();
}

/* ---- прогресс-плашка ---- */
function progressHtml() { return `<div class="progress glass" id="gprog"><div class="p-top"><b id="pStage"></b><span id="pInfo"></span><button class="btn sm" id="pCancel">${t('Отмена')}</button></div><div class="bar"><i id="pBar"></i></div></div>`; }
function bindProgress(root) {
  const upd = (p) => {
    const bar = $('#pBar', root); if (!bar) return;
    bar.style.width = (p ? p.percent : SML.game.pct) + '%';
    if (p) { $('#pStage', root).textContent = p.stage; $('#pInfo', root).textContent = p.files ? `${p.filesDone} / ${p.files} файлов · ${p.speed ? (p.speed / 1048576).toFixed(1) + ' МБ/с' : '—'} · осталось ${fmtBytes(p.bytesLeft)}` : ''; }
  };
  const c = $('#pCancel', root); if (c) c.onclick = () => api('mc:cancel');
  return bus.on('progress', upd);
}


/* ---- выбор скина: сетка слева, полный 3D-предпросмотр справа ---- */
const slimOf = (dataUrl) => new Promise(res => { const i = new Image(); i.onload = () => res(detectSlim(i)); i.onerror = () => res(false); i.src = dataUrl; });
async function openSkinPicker({ onPick } = {}) {
  await loadSkins(); let sel = currentSkinId(), viewer = null, hoverT = 0;
  const m = modal(`<h3>Выбор скина</h3>
    <div class="skin-pick"><div class="skin-grid" id="skGrid"></div>
      <div class="skin-prev"><div class="skin-stage" id="spStage"><div class="scene"><div class="model" id="spModel"></div></div><div class="floor"></div></div>
        <b id="spName" style="font-size:15px"></b><span class="muted" id="spInfo" style="font-size:12px;margin-top:-4px"></span>
        <div class="seg" id="spSeg"><button data-m="classic">Классика</button><button data-m="slim">Тонкие руки</button></div>
        <div class="head-tools"><button class="btn sm" data-view="front">Спереди</button><button class="btn sm" data-view="back">Сзади</button><button class="btn sm" data-view="free">Вращать</button></div></div></div>
    <div class="sheet-actions" style="justify-content:space-between"><div class="head-tools"><button class="btn" data-x="file">${ic('plus')} Загрузить файл</button><button class="btn" data-x="nick">${ic('download')} Скин по нику</button><input type="file" id="skFile" accept="image/png" hidden></div><button class="btn primary" data-x="done">Готово</button></div>
    <p class="faint" style="font-size:12px;margin-top:12px;line-height:1.5">Скин виден в лаунчере. Чтобы он отображался в игре, он должен быть установлен на лицензионном аккаунте (minecraft.net); офлайн-аккаунты в игре получают стандартный скин. Размер рук определяется автоматически, его можно поправить вручную.</p>`, {
    wide: true,
    onMount: (m) => {
      m.el.classList.add('xl');
      const grid = $('#skGrid', m.el);
      const rec = (id) => (SML.skins || []).find(x => x.id === id);
      const tile = (id, name, custom) => `<button class="sk ${id === sel ? 'on' : ''}" data-id="${esc(id)}"><img data-src="${esc(id)}" alt=""><span>${esc(name)}</span>${custom ? '<i class="del" data-del data-tip="Удалить">×</i>' : ''}</button>`;
      const draw = async () => {
        grid.innerHTML = SKIN_PRESETS.map(p => tile(p.id, p.name)).join('') + (SML.skins || []).map(s => tile(s.id, s.name, true)).join('');
        for (const img of $$('img[data-src]', grid)) skinHead(skinDataById(img.dataset.src)).then(u => { img.src = u; });
      };
      const showPrev = (id) => {
        const data = skinDataById(id), slim = skinSlimById(id), custom = !id.startsWith('preset:');
        const name = custom ? (rec(id) || {}).name : (SKIN_PRESETS.find(p => p.id === id) || {}).name;
        $('#spName', m.el).textContent = name || 'Скин'; $('#spInfo', m.el).textContent = (custom ? 'Свой скин' : 'Готовый скин') + ' · ' + (slim ? 'тонкие руки' : 'классические руки');
        $$('#spSeg button', m.el).forEach(b => { b.classList.toggle('on', (b.dataset.m === 'slim') === !!slim); b.disabled = !custom; });
        if (viewer) viewer.set(data, slim); else viewer = initSkinViewer($('#spStage', m.el), $('#spModel', m.el), data, slim);
      };
      const pick = async (id) => { sel = id; await applySkin(id); if (onPick) onPick(skinDataById(id)); draw(); showPrev(id); };
      const addSkin = async (name, data, slim) => { const r = await api('skins:add', name, data, slim); if (r.ok === false) return toast(r.error, 'err'); SML.skins = r.list; await pick(r.skin.id); toast('Скин «' + r.skin.name + '» добавлен', 'ok'); };
      grid.onclick = async (e) => {
        const t0 = e.target.closest('.sk'); if (!t0) return;
        if (e.target.closest('[data-del]')) { e.stopPropagation(); const s = rec(t0.dataset.id); if (!(await confirmDialog({ title: 'Удалить скин?', danger: true, confirm: 'Удалить', text: `«${esc(s.name)}» будет удалён из библиотеки.` }))) return; SML.skins = await api('skins:delete', s.id); if (sel === s.id) await pick('preset:steve'); else { draw(); showPrev(sel); } return; }
        pick(t0.dataset.id);
      };
      grid.addEventListener('mouseover', (e) => { const t0 = e.target.closest('.sk'); if (!t0) return; clearTimeout(hoverT); hoverT = setTimeout(() => showPrev(t0.dataset.id), 90); });
      grid.addEventListener('mouseleave', () => { clearTimeout(hoverT); hoverT = setTimeout(() => showPrev(sel), 200); });
      $('#spSeg', m.el).onclick = async (e) => {
        const b = e.target.closest('button'); if (!b || b.disabled || sel.startsWith('preset:')) return; const slim = b.dataset.m === 'slim';
        SML.skins = await api('skins:model', sel, slim); showPrev(sel); bus.emit('skin'); if (onPick) onPick(skinDataById(sel));
      };
      m.el.addEventListener('click', (e) => {
        const v = e.target.closest('[data-view]'); if (v && viewer) { if (v.dataset.view === 'front') viewer.pose(0, -8); else if (v.dataset.view === 'back') viewer.pose(180, -8); else viewer.pose(-28, -8, true); return; }
        const b = e.target.closest('[data-x]'); if (!b) return;
        if (b.dataset.x === 'done') return m.close();
        if (b.dataset.x === 'file') return $('#skFile', m.el).click();
        if (b.dataset.x === 'nick') {
          const n = modal(`<h3>Скин по нику</h3><p>Введите ник лицензионного игрока — лаунчер скачает его официальный скин с серверов Mojang.</p><label class="lbl">Ник</label><input class="field wide" id="nk" maxlength="16" placeholder="Notch"><div class="sheet-actions"><button class="btn" data-x="no">Отмена</button><button class="btn primary" data-x="go">Скачать</button></div>`, {
            onMount: (n) => { $('#nk', n.el).focus(); const go2 = async () => { const btn = $('[data-x=go]', n.el); btn.disabled = true; btn.innerHTML = '<span class="spinner"></span>'; const r = await api('skins:fetch', $('#nk', n.el).value); if (r.ok === false) { btn.disabled = false; btn.textContent = 'Скачать'; return toast(r.error, 'err'); } n.close(); addSkin(r.name, r.data, r.slim); };
              n.el.addEventListener('click', (ev) => { const x = ev.target.closest('[data-x]'); if (!x) return; if (x.dataset.x === 'no') n.close(); else go2(); }); $('#nk', n.el).addEventListener('keydown', (ev) => { if (ev.key === 'Enter') go2(); }); }
          });
        }
      });
      $('#skFile', m.el).onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; const rd = new FileReader(); rd.onload = async () => addSkin(f.name, rd.result, await slimOf(rd.result)); rd.readAsDataURL(f); };
      draw(); showPrev(sel);
    }
  });
  m.closed.then(() => { if (viewer) viewer.destroy(); });
  return m;
}

/* ---- вход в аккаунт: открывается из панели профиля слева внизу ---- */
let accountPickerOpen = false;
function openAccountPicker() {
  if (accountPickerOpen) return Promise.resolve(null);
  accountPickerOpen = true;
  return new Promise(async (resolve) => {
    await loadSkins();
    const gate = document.createElement('div'); gate.className = 'gate'; layer().appendChild(gate);
    let msOff = null;
    const close = (v) => { if (msOff) { msOff(); api('acc:msCancel'); } gate.remove(); document.removeEventListener('keydown', onKey); accountPickerOpen = false; resolve(v || null); };
    const onKey = (e) => { if (e.key === 'Escape') close(null); };
    document.addEventListener('keydown', onKey);
    const choose = async (id) => { SML.acc = await api('acc:setActive', id); const a = SML.acc.list.find(x => x.id === id); if (a) await saveSettings({ username: a.name }); bus.emit('accounts'); toast('Вы вошли как ' + (a ? a.name : ''), 'ok'); close(a); };
    const draw = () => {
      gate.innerHTML = `<div class="gate-box glass"><img src="../../assets/brand/icon-128.png" width="64" height="64" alt=""><h2>Войдите в аккаунт</h2><p class="muted">${SML.acc.list.length ? 'Выберите аккаунт или добавьте новый' : 'Добавьте аккаунт, чтобы начать играть'}</p>
        <div class="pick-grid">${SML.acc.list.map(a => `<button class="pick" data-id="${esc(a.id)}"><img data-skin="${esc(a.skinId || '')}" alt=""><b>${esc(a.name)}</b><span class="muted">${a.id === SML.acc.active ? 'Активный' : a.type === 'microsoft' ? 'Microsoft' : 'Офлайн'}</span></button>`).join('')}
          <button class="pick add" data-add="off"><span class="plus">+</span><b>Офлайн</b><span class="muted">по нику</span></button>
          <button class="pick add" data-add="ms"><span class="plus">+</span><b>Microsoft</b><span class="muted">лицензия</span></button></div>
        <div id="gForm"></div>
        <div class="gate-ask"><button class="btn sm" data-manage>Управление аккаунтами</button><button class="btn sm" data-close>Закрыть</button></div></div>`;
      for (const img of $$('img[data-skin]', gate)) skinHead(skinDataById(img.dataset.skin || 'preset:steve') || null).then(u => { img.src = u; });
    };
    draw();
    gate.addEventListener('click', async (e) => {
      if (e.target === gate || e.target.closest('[data-close]')) return close(null);
      if (e.target.closest('[data-manage]')) { close(null); return go('accounts'); }
      const p = e.target.closest('.pick[data-id]'); if (p) return choose(p.dataset.id);
      const add = e.target.closest('[data-add]'); if (!add) return;
      const form = $('#gForm', gate);
      if (add.dataset.add === 'off') {
        form.innerHTML = `<div class="gate-form"><input class="field" id="gNick" maxlength="16" placeholder="Никнейм (3–16 символов)"><button class="btn primary" id="gGo">Войти</button></div>`;
        const go2 = async () => { const r = await api('acc:addOffline', $('#gNick', gate).value); if (r.ok === false) return toast(r.error, 'err'); SML.acc = r; choose(r.list[r.list.length - 1].id); };
        $('#gGo', gate).onclick = go2; $('#gNick', gate).addEventListener('keydown', (ev) => { if (ev.key === 'Enter') go2(); }); $('#gNick', gate).focus();
      } else {
        const r = await api('acc:msLogin'); if (r.ok === false) return toast(r.error, 'err', 6000);
        form.innerHTML = `<div class="gate-form" style="flex-direction:column;gap:6px"><div class="muted">Введите код на <b>${esc(r.url)}</b>:</div><div class="code" style="font-size:26px">${esc(r.userCode)}</div><div class="muted"><span class="spinner" style="border-color:var(--field-hi);border-top-color:var(--accent)"></span> Ожидание входа…</div></div>`;
        if (msOff) msOff(); msOff = sml.on('auth:done', async (x) => { msOff(); msOff = null; if (x.ok) { await loadAccounts(); choose(SML.acc.active); } else { form.innerHTML = ''; toast('Вход не удался: ' + x.error, 'err', 7000); } });
      }
    });
  });
}

/* ---- создание/изменение сборки ---- */
let iconCache = null;
async function openCreateInstance(existing = null, { onSaved } = {}) {
  if (!iconCache) iconCache = await api('inst:icons');
  if (!SML.versions.length) await loadVersions();
  const e = existing || {}; let icon = e.icon || iconCache[Math.floor(Math.random() * iconCache.length)], cover = e.cover || WALLPAPERS[Math.floor(Math.random() * WALLPAPERS.length)];
  const rel = SML.versions.filter(v => v.type === 'release' || v.id === e.version);
  const m = modal(`<h3>${existing ? 'Изменить сборку' : t('Новая сборка')}</h3>
    <div class="icon-pick" id="mIcons">${iconCache.map(n => `<button data-i="${n}" class="${n === icon ? 'on' : ''}"><img src="../../assets/icons/instances/${n}.svg"></button>`).join('')}</div>
    <label class="lbl">Название</label><input id="mName" class="field wide" maxlength="40" placeholder="Моя сборка" value="${esc(e.name || '')}">
    <div class="two"><div><label class="lbl">Версия Minecraft</label><button class="dd" id="mVer" style="width:100%"></button></div>
    <div><label class="lbl">Загрузчик</label><button class="dd" id="mLoader" style="width:100%"></button></div></div>
    <label class="lbl">Обложка</label><div class="cover-pick" id="mCover">${WALLPAPERS.map(w => `<button data-c="${w}" class="${w === cover ? 'on' : ''}" style="background-image:url('../../assets/wallpapers/${w}.thumb.jpg')"></button>`).join('')}</div>
    <div id="mWarn" style="font-size:12.5px;margin-top:14px;min-height:18px;line-height:1.45"></div>
    <div class="sheet-actions"><button class="btn" data-x="no">${t('Отмена')}</button><button class="btn primary" data-x="yes" id="mSave">${t('Сохранить')}</button></div>`, {
    onMount: (m) => {
      let blocked = false, compatToken = 0;
      let ver = e.version || SML.S.selectedVersion || (rel[0] && rel[0].id), loader = e.loader || 'vanilla';
      dropdown($('#mVer', m.el), rel.map(v => ({ value: v.id, label: v.id })), ver, v => { ver = v; checkCompat(); });
      dropdown($('#mLoader', m.el), Object.entries(LOADER_NAMES).map(([value, label]) => ({ value, label })), loader, v => { loader = v; checkCompat(); });
      // совместимость: есть ли выбранный загрузчик для выбранной версии Minecraft
      const checkCompat = async () => {
        const my = ++compatToken, w = $('#mWarn', m.el), sv = $('#mSave', m.el);
        if (loader === 'vanilla' || !ver) { blocked = false; w.innerHTML = ''; sv.disabled = false; return; }
        w.innerHTML = '<span class="muted"><span class="spinner" style="border-color:var(--field-hi);border-top-color:var(--accent)"></span> Проверяю совместимость…</span>';
        const r = await api('loader:versions', loader, ver); if (my !== compatToken) return;
        if (r.ok === false) { blocked = false; sv.disabled = false; w.innerHTML = `<span class="muted">Не удалось проверить совместимость (${esc(r.error)}). Можно сохранить: проверка повторится при запуске.</span>`; return; }
        if (!r.list.length) { blocked = true; sv.disabled = true; w.innerHTML = `<span style="color:var(--err)">${LOADER_NAMES[loader]} недоступен для Minecraft ${esc(ver)}.</span> <span class="muted">Выберите другую версию или загрузчик.</span>`; return; }
        blocked = false; sv.disabled = false; const st = r.list.find(x => x.stable) || r.list[0];
        w.innerHTML = `<span style="color:var(--ok)">✓ ${LOADER_NAMES[loader]} доступен:</span> <span class="muted">${r.list.length} версий, будет выбрана ${esc(st.version)}${st.stable ? ' (стабильная)' : ''}.</span>`;
      };
      checkCompat();
      $('#mIcons', m.el).onclick = (ev) => { const b = ev.target.closest('button'); if (!b) return; icon = b.dataset.i; $$('#mIcons button', m.el).forEach(x => x.classList.toggle('on', x === b)); };
      $('#mCover', m.el).onclick = (ev) => { const b = ev.target.closest('button'); if (!b) return; cover = b.dataset.c; $$('#mCover button', m.el).forEach(x => x.classList.toggle('on', x === b)); };
      m.el.addEventListener('click', async (ev) => {
        const b = ev.target.closest('[data-x]'); if (!b) return; if (b.dataset.x === 'no') return m.close(null);
        const name = $('#mName', m.el).value.trim(); if (!name) { $('#mName', m.el).focus(); return toast('Введите название', 'err'); }
        if (!ver) return toast('Выберите версию Minecraft', 'err');
        if (blocked) return toast(`${LOADER_NAMES[loader]} недоступен для Minecraft ${ver}`, 'err');
        try {
          const l = await saveInstance({ id: e.id, name, icon, cover, version: ver, loader, loaderVersion: e.id && e.loader === loader && e.version === ver ? e.loaderVersion : null });
          toast(existing ? 'Сборка обновлена' : 'Сборка создана', 'ok'); m.close(true);
          if (onSaved) onSaved(l);
          else if (!existing) go('instance', { id: l[l.length - 1].id });
        } catch (err) { toast(err.message, 'err'); }
      });
      $('#mName', m.el).focus();
    }
  });
}

/* ---- окно аварийного завершения игры ---- */
function crashDialog(s) {
  const text = (s.tail || []).join('\n'), an = s.analysis || { hints: [], suspects: [], summary: '' };
  const sus = (an.suspects || []).map(x => `<div class="mod"><div class="grow"><b>${esc(x.name)}</b><span class="muted" style="font-size:12.5px">${x.file ? esc(x.file) : 'файл не найден в папке модов'}</span></div>${x.file && s.instanceId ? `<button class="btn sm" data-dis="${esc(x.file)}">Отключить мод</button>` : ''}</div>`).join('');
  modal(`<h3>Игра завершилась с ошибкой (код ${esc(s.code)})</h3>
    ${an.summary ? `<p style="margin-bottom:10px"><b style="color:var(--text)">Причина:</b> ${esc(an.summary)}</p>` : ''}
    ${(an.hints || []).length ? `<div class="panel pad glass" style="margin-bottom:12px">${an.hints.map(h => `<div style="display:flex;gap:8px;margin:4px 0;line-height:1.45"><span style="color:var(--warn)">●</span><span style="color:var(--text)">${esc(h)}</span></div>`).join('')}</div>` : ''}
    ${sus ? `<div class="section-title" style="padding:0 0 6px">Возможно виноваты моды</div><div class="panel glass" style="margin-bottom:12px">${sus}</div>` : ''}
    <details><summary class="muted" style="cursor:pointer;margin-bottom:8px">Последние строки вывода Minecraft</summary><pre style="max-height:220px;overflow:auto;padding:12px;border-radius:12px;background:var(--field);font:12px var(--mono);white-space:pre-wrap;word-break:break-all;-webkit-user-select:text;user-select:text">${esc(text)}</pre></details>
    <div class="sheet-actions"><button class="btn" data-x="copy">Копировать</button><button class="btn primary" data-x="ok">Закрыть</button></div>`, {
    wide: true,
    onMount: (m) => m.el.addEventListener('click', async (e) => {
      const d = e.target.closest('[data-dis]');
      if (d) { const r = await api('mods:toggle', s.instanceId, d.dataset.dis); if (r.ok === false) return toast(r.error, 'err'); d.disabled = true; d.textContent = 'Отключён'; return toast('Мод отключён — запустите игру снова', 'ok'); }
      const b = e.target.closest('[data-x]'); if (!b) return;
      if (b.dataset.x === 'copy') navigator.clipboard.writeText(`${an.summary}\n${(an.hints || []).join('\n')}\n\n${text}`).then(() => toast('Скопировано', 'ok')); else m.close();
    })
  });
}

/* ---- окно «Что нового» после обновления лаунчера ---- */
const verCmp = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d > 0 ? 1 : -1; } return 0; };
function showWhatsNew(from, to) {
  // записи новее прежней версии (если прежняя неизвестна — только последняя)
  const list = from ? CHANGELOG.filter(c => verCmp(c.version, from) > 0 && verCmp(c.version, to) <= 0) : CHANGELOG.slice(0, 1);
  if (!list.length) return;
  const sec = (title, items, cls) => items && items.length ? `<div style="margin-top:12px"><span class="badge ${cls}">${title}</span>${items.map(i => `<div style="display:flex;gap:10px;margin:6px 0;line-height:1.45"><span class="muted">•</span><span>${esc(i)}</span></div>`).join('')}</div>` : '';
  modal(`<h3>Лаунчер обновлён до ${esc(to)}</h3>${from ? `<p>Было: ${esc(from)}</p>` : ''}
    <div style="max-height:56vh;overflow:auto;padding-right:6px;margin-top:6px">${list.map(c => `<div style="margin-top:14px"><b style="font-size:16px">Версия ${esc(c.version)}</b>${sec('Добавлено', c.added, 'ok')}${sec('Улучшено', c.improved, '')}${sec('Исправлено', c.fixed, 'warn')}</div>`).join('')}</div>
    <div class="sheet-actions"><button class="btn" data-x="all">Все изменения</button><button class="btn primary" data-x="ok">Понятно</button></div>`, {
    wide: true, onMount: (m) => m.el.addEventListener('click', (e) => { const b = e.target.closest('[data-x]'); if (!b) return; m.close(); if (b.dataset.x === 'all') go('news'); })
  });
}

/* ---- экспорт сборки для друзей (.mrpack) ---- */
function openExportDialog(inst) {
  modal(`<h3>Поделиться сборкой</h3><p>Лаунчер упакует сборку в один небольшой файл <b style="color:var(--text)">.mrpack</b>. Друг откроет его в этом лаунчере («Сборки» → «Импорт») или в любом лаунчере с поддержкой Modrinth.</p>
    <label class="lbl">Название</label><input class="field wide" id="xName" maxlength="40" value="${esc(inst.name)}">
    <div class="two"><div><label class="lbl">Версия сборки</label><input class="field wide" id="xVer" maxlength="20" value="1.0.0"></div><div></div></div>
    <label class="lbl">Описание (необязательно)</label><input class="field wide" id="xSum" maxlength="300" placeholder="Коротко, что внутри">
    <div style="margin-top:14px;display:flex;flex-direction:column;gap:10px">
      <label style="display:flex;gap:10px;align-items:flex-start;cursor:pointer"><input type="checkbox" id="xCfg" checked style="margin-top:3px"><span>Настройки модов (папка config)<br><span class="faint" style="font-size:12px">Иногда там бывают личные данные (например, ключи модов): проверьте, если сомневаетесь</span></span></label>
      <label style="display:flex;gap:10px;align-items:flex-start;cursor:pointer"><input type="checkbox" id="xRes" style="margin-top:3px"><span>Ресурс-паки и шейдеры<br><span class="faint" style="font-size:12px">Найденные на Modrinth пойдут ссылками, остальные — внутрь файла (он станет тяжелее)</span></span></label></div>
    <p class="faint" style="font-size:12px;margin-top:14px;line-height:1.5">Моды с Modrinth попадут ссылками, без самих файлов; остальные — внутрь архива. Никогда не включаются: миры, личный options.txt, список серверов и аккаунты.</p>
    <div class="sheet-actions"><button class="btn" data-x="no">${t('Отмена')}</button><button class="btn primary" data-x="go">${ic('download')} Сохранить файл…</button></div>`, {
    onMount: (m) => m.el.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-x]'); if (!b) return; if (b.dataset.x === 'no') return m.close();
      b.disabled = true; b.innerHTML = '<span class="spinner"></span> Упаковка…';
      const r = await api('packs:export', inst.id, { name: $('#xName', m.el).value.trim() || inst.name, version: $('#xVer', m.el).value.trim() || '1.0.0', summary: $('#xSum', m.el).value.trim(), includeConfig: $('#xCfg', m.el).checked, includeResources: $('#xRes', m.el).checked });
      if (r.cancelled) { b.disabled = false; b.innerHTML = `${ic('download')} Сохранить файл…`; return; }
      if (r.ok === false) { b.disabled = false; b.innerHTML = `${ic('download')} Сохранить файл…`; return toast('Не удалось: ' + r.error, 'err', 8000); }
      m.close(); toast(`Готово: ${r.linked} файлов ссылками, ${r.inArchive} внутри, ${fmtBytes(r.size)}`, 'ok', 7000);
    })
  });
}

/* ---- общие действия над сборкой ---- */
async function deleteInstanceFlow(inst) {
  const r = await confirmDialog({ title: 'Удалить сборку?', danger: true, confirm: 'Удалить', text: `«${esc(inst.name)}» будет удалена из лаунчера.`, extra: '<label style="display:flex;gap:8px;align-items:center;margin-top:14px"><input type="checkbox" data-extra checked> Удалить также файлы сборки (миры, моды, настройки)</label>' });
  if (!r) return false;
  const res = await api('inst:delete', inst.id, r.checked);
  if (res && res.ok === false) { toast(res.error, 'err'); return false; }
  SML.instances = res; if (SML.S.selectedInstance === inst.id) await saveSettings({ selectedInstance: null });
  bus.emit('instances'); toast('Сборка удалена', 'ok'); return true;
}
function instanceMenu(x, y, inst, { onChange } = {}) {
  menu(x, y, [
    { label: 'Играть', icon: 'play', onClick: () => launch(inst.id) },
    { label: 'Открыть', icon: 'grid', onClick: () => go('instance', { id: inst.id }) },
    { label: inst.favorite ? 'Убрать из избранного' : 'В избранное', icon: 'star', onClick: async () => { await saveInstance({ id: inst.id, favorite: !inst.favorite }); } },
    { label: 'Изменить…', icon: 'edit', onClick: () => openCreateInstance(inst) },
    { label: 'Дублировать', icon: 'cube', onClick: async () => { const r = await api('inst:duplicate', inst.id); if (r.ok === false) return toast(r.error, 'err'); SML.instances = r; bus.emit('instances'); toast('Копия создана', 'ok'); } },
    { label: 'Открыть папку', icon: 'folder', onClick: () => api('inst:openFolder', inst.id) },
    { label: 'Поделиться сборкой (.mrpack)…', icon: 'download', onClick: () => openExportDialog(inst) },
    { hr: true },
    { label: 'Удалить…', icon: 'trash', danger: true, onClick: async () => { if (await deleteInstanceFlow(inst) && onChange) onChange(); } }
  ]);
}

/* ---- версии Minecraft (каталог Mojang) ---- */
async function loadVersions(force = false) {
  const r = await api('versions:list', force);
  SML.versionsOk = !!r.ok; SML.versions = r.versions || []; SML.latest = r.latest || null; SML.versionsErr = r.error; SML.offline = !!r.offline;
  if (!SML.S.selectedVersion && r.latest) await saveSettings({ selectedVersion: r.latest.release });
  bus.emit('versions'); if (force) toast(r.ok ? 'Каталог версий обновлён' : 'Нет подключения к Mojang', r.ok ? 'ok' : 'err');
  return r;
}
// Выбор версии из каталога (release/snapshot/beta/alpha, поиск) — возвращает id или null.
// Выбор версии и загрузчика: строки «Release 26.3», «Forge 26.3», «Fabric 26.3»… Возвращает {id, loader} или null.
const loaderMcCache = {};
function pickVersion(current, currentLoader = 'vanilla') {
  return new Promise(resolve => {
    let filter = 'release', loader = currentLoader || 'vanilla', q = '', supported = null, loading = false;
    const TYPE_LABEL = { release: 'Release', snapshot: 'Snapshot', old_beta: 'Beta', old_alpha: 'Alpha' };
    const m = modal(`<h3>Версия Minecraft</h3><input class="field wide" id="vq" placeholder="Поиск по номеру">
      <div class="chips" id="vt" style="margin:12px 0 8px">${[['release', 'Релизы'], ['snapshot', 'Снапшоты'], ['old_beta', 'Beta'], ['old_alpha', 'Alpha']].map(([v, l]) => `<button class="chip ${v === filter ? 'on' : ''}" data-f="${v}">${l}</button>`).join('')}</div>
      <div class="chips" id="vld" style="margin-bottom:12px"><span class="muted" style="font-size:12.5px;align-self:center">Загрузчик</span>${Object.entries(LOADER_NAMES).map(([v, l]) => `<button class="chip ${v === loader ? 'on' : ''}" data-l="${v}">${l}</button>`).join('')}</div>
      <div id="vl" style="max-height:320px;overflow:auto"></div>
      <div class="sheet-actions"><span class="faint" style="margin-right:auto" id="vc"></span><button class="btn" data-x>Закрыть</button></div>`, {
      onMount: (m) => {
        const draw = () => {
          const rows = loading ? [] : SML.versions.filter(v => v.type === filter && (!supported || supported.has(v.id)) && (!q || v.id.toLowerCase().includes(q)));
          $('#vc', m.el).textContent = loading ? 'Загрузка списка…' : `${rows.length} версий${SML.offline ? ' · из кэша' : ''}`;
          $('#vl', m.el).innerHTML = loading ? '<div class="skeleton" style="min-height:90px"></div>' : rows.slice(0, 400).map(v => {
            const on = v.id === current && loader === currentLoader;
            return `<button data-id="${esc(v.id)}" style="display:flex;align-items:center;gap:10px;width:100%;padding:9px 12px;border-radius:10px;${on ? 'background:var(--accent);color:#fff' : ''}"><span style="font-weight:600">${loader === 'vanilla' ? TYPE_LABEL[filter] : LOADER_NAMES[loader]} ${esc(v.id)}</span><small style="margin-left:auto;opacity:.6">${v.releaseTime.slice(0, 10)}</small></button>`;
          }).join('') || `<div class="empty">${loader === 'vanilla' ? 'Ничего не найдено' : `Для ${LOADER_NAMES[loader]} нет таких версий`}</div>`;
        };
        const setLoader = async (l) => {
          loader = l; supported = null;
          if (l !== 'vanilla') {
            if (!loaderMcCache[l]) { loading = true; draw(); const r = await api('loader:minecraft', l); loading = false; if (r.ok === false) { toast('Не удалось получить список для ' + LOADER_NAMES[l] + ': ' + r.error, 'err'); loader = 'vanilla'; $$('#vld .chip', m.el).forEach(x => x.classList.toggle('on', x.dataset.l === 'vanilla')); draw(); return; } loaderMcCache[l] = new Set(r.list); }
            supported = loaderMcCache[l];
          }
          draw();
        };
        m.el.addEventListener('click', (e) => {
          const f = e.target.closest('[data-f]'); if (f) { filter = f.dataset.f; $$('#vt .chip', m.el).forEach(x => x.classList.toggle('on', x === f)); draw(); return; }
          const l = e.target.closest('[data-l]'); if (l) { $$('#vld .chip', m.el).forEach(x => x.classList.toggle('on', x === l)); setLoader(l.dataset.l); return; }
          const r = e.target.closest('[data-id]'); if (r) return m.close({ id: r.dataset.id, loader });
          if (e.target.closest('[data-x]')) m.close(null);
        });
        $('#vq', m.el).oninput = (e) => { q = e.target.value.trim().toLowerCase(); draw(); };
        setLoader(loader); $('#vq', m.el).focus();
      }
    });
    m.closed.then(resolve);
  });
}
