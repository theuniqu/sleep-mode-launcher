/* Запуск интерфейса: боковая панель, горячие клавиши, начальная загрузка данных. */
function buildSidebar() {
  const nav = ['home', 'library', 'mods', 'shots', 'news'];
  const logged = !!activeAccount(), acc = activeAccount() || { name: '', type: 'offline' };
  $('#side').innerHTML = `<div class="brand"><img src="../../assets/brand/icon-128.png" alt=""><div><b>Sleep Mode</b><span>Launcher</span></div></div>
    <div class="side-label">Главное меню</div>
    ${nav.map(id => `<button class="nav-item" data-page="${id}">${ic(SML.pages[id].icon)}<span>${t(SML.pages[id].title)}</span></button>`).join('')}
    <div class="spacer"></div>
    <div class="side-label">Система</div>
    <button class="nav-item" data-page="spot">${ic('search')}<span>${t('Поиск')}</span><span class="kbd">Ctrl K</span></button>
    <button class="nav-item" data-page="settings">${ic('gear')}<span>${t('Настройки')}</span></button>
    <div class="profile" data-page="profile">${logged ? `<div class="avatar">${esc((acc.name || '?')[0].toUpperCase())}</div><div><b>${esc(acc.name)}</b><span>${acc.type === 'microsoft' ? 'Microsoft-аккаунт' : 'Офлайн-аккаунт'}</span></div>` : `<div class="avatar" style="background:var(--field-hi)">${ic('user')}</div><div><b>Войдите в аккаунт</b><span>Офлайн или Microsoft</span></div>`}</div>`;
  if (logged) skinHead(currentSkinData()).then(u => { const av = $('#side .profile .avatar'); if (av && u) { av.style.background = 'none'; av.innerHTML = `<img src="${u}" style="width:100%;height:100%;border-radius:10px;image-rendering:pixelated" alt="">`; } });
  $$('#side [data-page]').forEach(b => b.onclick = () => b.dataset.page === 'spot' ? spotlight() : b.dataset.page === 'profile' ? openAccountPicker() : go(b.dataset.page));
  if (SML.current) $$('#side .nav-item').forEach(n => n.classList.toggle('active', n.dataset.page === (SML.pages[SML.current].nav || SML.current)));
}

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); spotlight(); return; }
  if (e.altKey && /^[1-6]$/.test(e.key)) { const p = Object.entries(SML.pages).find(([, v]) => v.key === e.key); if (p) { e.preventDefault(); go(p[0]); } }
});
window.addEventListener('error', (e) => console.error('UI error:', e.message));
window.addEventListener('unhandledrejection', (e) => { console.error('UI rejection:', e.reason); });

(async function init() {
  SML.S = await api('settings:get');
  if (!WALLPAPERS.includes(SML.S.wallpaper) || ['#7B83FF', '#3DDC97', '#B6F23C'].includes(String(SML.S.accent).toUpperCase())) { SML.S = await api('settings:set', { wallpaper: WALLPAPERS.includes(SML.S.wallpaper) ? SML.S.wallpaper : 'night', accent: ['#7B83FF', '#3DDC97', '#B6F23C'].includes(String(SML.S.accent).toUpperCase()) ? '#D2A6D4' : SML.S.accent, themePreset: null }); }
  applyAppearance();
  await Promise.all([loadInstances(), loadAccounts(), loadSkins()]);
  buildSidebar(); go('home', {}, { replace: true });
  new MutationObserver(() => syncRanges()).observe($('#view'), { childList: true, subtree: true }); syncRanges();
  bus.on('accounts', buildSidebar); bus.on('skin', buildSidebar);
  const gs = await api('mc:state'); if (gs && gs.running) { SML.game = { state: 'running', instanceId: gs.instanceId || null, pct: 100, p: null }; bus.emit('game'); }
  if (gs && gs.lastExit) crashDialog(gs.lastExit);
  if (SML.S.updateRepo) api('upd:check').then(r => { if (r && r.ok && r.available) { SML.update = r; bus.emit('update', r); toast(`Доступна новая версия лаунчера: ${r.version}`, 'info', 6000); } });
  sml.on('worlds:backup', (r) => toast(`Сохранена резервная копия мира (${r.made.length})`, 'ok'));
  loadVersions().then(() => { if (SML.current === 'home') rerender(); });
  // после обновления — окно с тем, что добавлено и исправлено
  try {
    const cur = (await api('app:info')).version;
    if (SML.S.lastSeenVersion !== cur) { if (SML.S.lastSeenVersion) showWhatsNew(SML.S.lastSeenVersion, cur); await saveSettings({ lastSeenVersion: cur }); } // новая установка: окно не нужно
  } catch {}
  window.__ready = true;
})();
