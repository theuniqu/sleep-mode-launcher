/* Карточки сборок (общие) и страница «Сборки». */
function statusOf(i) { const c = statusCache.get(i.loader + '-' + i.version); return c ? c.v : null; }
async function prefetchStatuses(list) { await Promise.all(list.map(i => playStatus({ versionId: i.version, loader: i.loader }))); }
function statusBadge(i) {
  if (SML.game.state === 'running' && SML.game.instanceId === i.id) return '<span class="badge ok"><span class="dot"></span> Запущена</span>';
  if (SML.game.state === 'preparing' && SML.game.instanceId === i.id) return `<span class="badge warn">Подготовка ${SML.game.pct}%</span>`;
  const s = statusOf(i);
  if (!s) return '<span class="badge gray">…</span>';
  return s.state === 'install' ? '<span class="badge gray">Не установлена</span>' : s.state === 'update' ? '<span class="badge warn">Доступно обновление</span>' : '<span class="badge ok">Готова</span>';
}
function instCardHtml(i, { mini = false } = {}) {
  const running = SML.game.state === 'running' && SML.game.instanceId === i.id;
  const m = playButtonModel(i.id, statusOf(i));
  return `<div class="inst glass ${running ? 'running' : ''} ${mini ? 'mini' : ''}" data-id="${esc(i.id)}">
    <button class="fav ${i.favorite ? 'on' : ''}" data-act="fav" data-tip="${i.favorite ? 'Убрать из избранного' : 'В избранное'}">${ic('star')}</button>
    <div class="art" style="background-image:${coverOf(i)}"></div><img class="ico" src="${iconOf(i)}" alt="">
    <div class="body"><div><b>${esc(i.name)}</b><span class="muted" style="font-size:12.5px">Minecraft ${esc(i.version)} · ${ago(i.lastPlayed)}</span></div>
      <div class="tags"><span class="badge">${LOADER_NAMES[i.loader]}</span>${statusBadge(i)}</div>
      <div class="foot"><button class="play sm ${m.cls}" data-act="play" ${m.off ? 'disabled' : ''}><span>${m.label}</span></button><button class="btn sm icon" data-act="menu" data-tip="Действия">${ic('more')}</button></div></div></div>`;
}
const newInstTile = () => `<div class="inst glass add" data-act="new">${ic('plus', '')}<span>${t('Новая сборка')}</span></div>`;
function bindInstCards(root, { onChange } = {}) {
  root.addEventListener('click', async (e) => {
    const card = e.target.closest('.inst'); if (!card) return;
    if (card.dataset.act === 'new' || e.target.closest('[data-act=new]')) return openCreateInstance();
    const inst = instById(card.dataset.id); if (!inst) return;
    const a = e.target.closest('[data-act]');
    if (a && a.dataset.act === 'fav') { e.stopPropagation(); return saveInstance({ id: inst.id, favorite: !inst.favorite }); }
    if (a && a.dataset.act === 'play') { e.stopPropagation(); return launch(inst.id); }
    if (a && a.dataset.act === 'menu') { e.stopPropagation(); const r = a.getBoundingClientRect(); return instanceMenu(r.left, r.bottom + 4, inst, { onChange }); }
    go('instance', { id: inst.id });
  });
  root.addEventListener('contextmenu', (e) => { const card = e.target.closest('.inst[data-id]'); if (!card) return; e.preventDefault(); instanceMenu(e.clientX, e.clientY, instById(card.dataset.id), { onChange }); });
}

SML.pages.library = {
  title: 'Сборки', icon: 'grid', key: '2', cleanups: [],
  render(el) {
    const st = this.state = this.state || { q: '', filter: 'all', sort: 'recent' };
    el.innerHTML = `<div class="page-head"><h2 class="title">${t('Сборки')}</h2><div class="head-tools">
      <div class="search">${ic('search')}<input class="field" id="lq" placeholder="${t('Поиск')}" value="${esc(st.q)}"></div><button class="dd" id="lsort"></button><button class="btn" id="lImp" data-tip="Установить сборку из файла: .mrpack (Modrinth) или .zip (CurseForge)">${ic('download')} Импорт</button><button class="btn primary" id="lnew">${ic('plus')} ${t('Новая сборка')}</button></div></div>
      <div class="chips" id="lchips">${[['all', 'Все'], ['fav', 'Избранные'], ['fabric', 'Fabric'], ['quilt', 'Quilt'], ['forge', 'Forge'], ['neoforge', 'NeoForge'], ['vanilla', 'Vanilla']].map(([v, l]) => `<button class="chip ${st.filter === v ? 'on' : ''}" data-f="${v}">${l}</button>`).join('')}</div>
      <div id="lgrid" class="grid"></div>`;
    dropdown($('#lsort', el), [{ value: 'recent', label: 'Недавние' }, { value: 'name', label: 'По названию' }, { value: 'version', label: 'По версии' }, { value: 'played', label: 'По времени игры' }], st.sort, v => { st.sort = v; draw(); });
    const grid = $('#lgrid', el);
    const draw = () => {
      let l = SML.instances.filter(i => (!st.q || (i.name + ' ' + i.version + ' ' + i.loader).toLowerCase().includes(st.q.toLowerCase())) && (st.filter === 'all' || (st.filter === 'fav' ? i.favorite : i.loader === st.filter)));
      const cmp = { recent: (a, b) => (b.lastPlayed || b.created) - (a.lastPlayed || a.created), name: (a, b) => a.name.localeCompare(b.name), version: (a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }), played: (a, b) => (b.playedMs || 0) - (a.playedMs || 0) }[st.sort];
      l = l.slice().sort(cmp);
      grid.innerHTML = l.length || !SML.instances.length ? l.map(i => instCardHtml(i)).join('') + newInstTile()
        : `<div class="empty glass" style="grid-column:1/-1">${ic('search')}<b>Ничего не найдено</b>Измените запрос или фильтр</div>`;
    };
    draw(); prefetchStatuses(SML.instances).then(() => SML.current === 'library' && draw());
    $('#lq', el).oninput = debounce((e) => { st.q = e.target.value; draw(); }, 120);
    $('#lchips', el).onclick = (e) => { const b = e.target.closest('[data-f]'); if (!b) return; st.filter = b.dataset.f; $$('#lchips .chip', el).forEach(x => x.classList.toggle('on', x === b)); draw(); };
    $('#lnew', el).onclick = () => openCreateInstance();
    $('#lImp', el).onclick = async (e) => {
      const b = e.currentTarget; b.disabled = true; b.innerHTML = '<span class="spinner"></span> Установка…';
      const r = await api('packs:import'); b.disabled = false; b.innerHTML = `${ic('download')} Импорт`;
      if (r.cancelled) return; if (r.ok === false) return toast('Не удалось установить сборку: ' + r.error, 'err', 8000);
      SML.instances = r.list; bus.emit('instances'); toast(`Сборка «${r.instance.name}» установлена`, 'ok'); if (r.failed && r.failed.length) toast(`Не удалось скачать файлов: ${r.failed.length}. Остальное установлено`, 'info', 9000); go('instance', { id: r.instance.id });
    };
    bindInstCards(grid);
    this.cleanups = [bus.on('instances', draw), bus.on('game', debounce(draw, 60))];
  },
  leave() { this.cleanups.forEach(f => f()); this.cleanups = []; }
};
