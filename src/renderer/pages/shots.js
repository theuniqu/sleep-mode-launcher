/* Скриншоты: адаптивная галерея, ленивые превью, просмотр в полном размере. */
function mountShots(root, { instanceId = null } = {}) {
  let shots = [], filter = instanceId, dead = false;
  const own = !!instanceId;
  root.innerHTML = `${own ? '' : `<div class="head-tools" style="justify-content:space-between"><div class="muted" id="sCount"></div><div class="head-tools"><button class="dd" id="sFilter"></button><button class="btn" id="sRefresh">${ic('refresh')}</button></div></div>`}<div class="shots" id="sGrid"></div>`;
  const grid = $('#sGrid', root);
  const io = new IntersectionObserver((ents) => ents.forEach(async (en) => {
    if (!en.isIntersecting) return; io.unobserve(en.target);
    const url = await api('shots:thumb', en.target.dataset.i, en.target.dataset.f);
    if (!dead && typeof url === 'string') en.target.style.backgroundImage = `url("${url}")`;
  }), { root: $('#view'), rootMargin: '200px' });
  const list = () => shots.filter(s => !filter || s.instanceId === filter);
  const nameOf = (id) => (instById(id) || { name: id === 'default' ? 'Быстрый запуск' : 'Удалённая сборка' }).name;
  const draw = () => {
    const l = list(); const c = $('#sCount', root); if (c) c.textContent = `${l.length} скриншотов`;
    grid.innerHTML = l.length ? l.map((s, k) => `<div class="shot glass" data-k="${k}"><div class="img" data-i="${esc(s.instanceId)}" data-f="${esc(s.file)}"></div><div class="cap"><span>${fmtDate(s.time)}</span><span>${own ? '' : esc(nameOf(s.instanceId))}</span></div></div>`).join('')
      : `<div class="empty glass" style="grid-column:1/-1">${ic('image')}<b>Скриншотов пока нет</b>Нажмите F2 в игре — снимки появятся здесь</div>`;
    $$('.img', grid).forEach(n => io.observe(n));
  };
  const load = async () => { const r = await api('shots:list'); if (dead) return; shots = r.ok === false ? [] : r.shots; draw(); };
  const f = $('#sFilter', root);
  if (f) { const opts = [{ value: '', label: 'Все сборки' }, ...SML.instances.map(i => ({ value: i.id, label: i.name })), { value: 'default', label: 'Быстрый запуск' }]; dropdown(f, opts, filter || '', v => { filter = v || null; draw(); }); $('#sRefresh', root).onclick = load; }
  grid.onclick = (e) => {
    const c = e.target.closest('.shot'); if (!c) return;
    lightbox({
      index: +c.dataset.k, count: () => list().length,
      get: async (i) => { const s = list()[i]; return { src: await api('shots:full', s.instanceId, s.file), caption: `${fmtDate(s.time)} · ${nameOf(s.instanceId)} · ${fmtBytes(s.size)}` }; },
      actions: [
        { label: 'В папке', run: (i) => { const s = list()[i]; api('shots:reveal', s.instanceId, s.file); } },
        { label: 'Удалить', run: async (i) => { const s = list()[i]; const ok = await confirmDialog({ title: 'Удалить скриншот?', danger: true, confirm: 'Удалить', text: 'Файл будет удалён без возможности восстановления.' }); if (!ok) return; await api('shots:delete', s.instanceId, s.file); shots = shots.filter(x => x !== s); draw(); return 'redraw'; } }
      ]
    });
  };
  load();
  return () => { dead = true; io.disconnect(); };
}
SML.pages.shots = {
  title: 'Скриншоты', icon: 'image', key: '4', un: null,
  render(el) { el.innerHTML = `<div class="page-head"><h2 class="title">${t('Скриншоты')}</h2></div><div id="sBody" style="display:flex;flex-direction:column;gap:14px"></div>`; this.un = mountShots($('#sBody', el)); },
  leave() { if (this.un) this.un(); this.un = null; }
};
