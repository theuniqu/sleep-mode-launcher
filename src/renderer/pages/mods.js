/* Каталог Modrinth: моды, сборки, шейдеры, текстур-паки. Поиск, фильтры, установка в выбранную сборку. */
const KINDS = [['mod', 'Моды'], ['modpack', 'Сборки'], ['shader', 'Шейдеры'], ['resourcepack', 'Текстуры']];
const KIND_CATS = {
  mod: [['', 'Все'], ['optimization', 'Оптимизация'], ['technology', 'Технологии'], ['adventure', 'Приключения'], ['magic', 'Магия'], ['utility', 'Утилиты'], ['decoration', 'Декор'], ['library', 'Библиотеки'], ['worldgen', 'Генерация мира']],
  modpack: [['', 'Все'], ['adventure', 'Приключения'], ['technology', 'Технологии'], ['magic', 'Магия'], ['lightweight', 'Лёгкие'], ['multiplayer', 'Мультиплеер'], ['optimization', 'Оптимизация']],
  shader: [['', 'Все'], ['realistic', 'Реализм'], ['fantasy', 'Фэнтези'], ['vanilla-like', 'Близко к оригиналу'], ['cartoon', 'Мультяшные'], ['potato', 'Для слабых ПК'], ['low', 'Низкая нагрузка']],
  resourcepack: [['', 'Все'], ['16x', '16x'], ['32x', '32x'], ['64x', '64x'], ['128x', '128x'], ['realistic', 'Реализм'], ['simplistic', 'Минимализм'], ['themed', 'Тематические'], ['gui', 'Интерфейс']]
};
const KIND_WORD = { mod: 'модов', modpack: 'сборок', shader: 'шейдеров', resourcepack: 'текстур' };

SML.pages.mods = {
  title: 'Моды', icon: 'cube', key: '3', cleanups: [], token: 0,
  render(el, params = {}) {
    const st = this.st = this.st || { kind: 'mod', q: '', loader: null, category: '', mc: null, sort: 'relevance', fit: true, offset: 0, target: null, installed: {} };
    if (params.target) { st.target = params.target; st.fit = true; }
    if (params.kind && KIND_CATS[params.kind]) { st.kind = params.kind; st.category = ''; }
    if (!instById(st.target)) st.target = SML.S.selectedInstance && instById(SML.S.selectedInstance) ? SML.S.selectedInstance : (SML.instances[0] || {}).id || null;
    const inst = () => instById(st.target);
    const isRes = () => st.kind === 'shader' || st.kind === 'resourcepack';
    el.innerHTML = `<div class="page-head"><h2 class="title">${t('Моды')}</h2><div class="head-tools"><div class="seg" id="kKind">${KINDS.map(([v, l]) => `<button data-k="${v}" class="${st.kind === v ? 'on' : ''}">${l}</button>`).join('')}</div><div class="search">${ic('search')}<input class="field" id="kq" style="width:260px" placeholder="" value="${esc(st.q)}"></div></div></div>
      <div id="kHint"></div>
      <div class="filters glass"><div class="line"><button class="dd" id="kSort"></button><button class="dd" id="kMc"></button>
        <label class="chip ${st.fit ? 'on' : ''}" id="kFit" style="cursor:pointer"></label></div>
        <div class="line" id="kLoaderLine"><span class="muted" style="font-size:12.5px">Загрузчик</span><div class="chips" id="kLoader">${['fabric', 'quilt', 'forge', 'neoforge'].map(l => `<button class="chip ${st.loader === l ? 'on' : ''}" data-l="${l}">${LOADER_NAMES[l]}</button>`).join('')}</div></div>
        <div class="line"><span class="muted" style="font-size:12.5px">Категория</span><div class="chips" id="kCat"></div></div></div>
      <div id="kRes" class="proj-list"></div>
      <div class="dock glass"><div class="grow"><div class="muted" style="font-size:12px">${t('Установка в…')}</div><div id="kDockInfo" style="font-weight:600"></div></div><button class="dd" id="kTarget" style="min-width:220px"></button></div>`;

    const effective = () => { const i = inst(); if (st.kind === 'modpack') return { loader: st.loader, mc: st.mc }; if (isRes()) return { loader: null, mc: st.fit && i ? i.version : st.mc }; return { loader: st.fit && i && i.loader !== 'vanilla' ? i.loader : st.loader, mc: st.fit && i ? i.version : st.mc }; };
    const info = () => { const i = inst(); $('#kDockInfo', el).textContent = i ? `${i.name} · ${LOADER_NAMES[i.loader]} ${i.version}` : 'Нет сборок — создайте сборку'; };
    dropdown($('#kSort', el), [{ value: 'relevance', label: 'Релевантность' }, { value: 'downloads', label: 'Загрузки' }, { value: 'follows', label: 'Подписчики' }, { value: 'newest', label: 'Новые' }, { value: 'updated', label: 'Обновлённые' }], st.sort, v => { st.sort = v; load(true); });
    const rels = [{ value: '', label: 'Любая версия' }, ...SML.versions.filter(v => v.type === 'release').slice(0, 60).map(v => ({ value: v.id, label: v.id }))];
    dropdown($('#kMc', el), rels, st.mc || '', v => { st.mc = v || null; st.fit = false; $('#kFit', el).classList.remove('on'); load(true); });
    dropdown($('#kTarget', el), SML.instances.length ? SML.instances.map(i => ({ value: i.id, label: i.name })) : [{ value: '', label: 'Нет сборок' }], st.target || '', v => { st.target = v; info(); load(true); });
    info();

    const applyKind = () => {
      $('#kFit', el).classList.toggle('hidden', st.kind === 'modpack');
      $('#kFit', el).textContent = isRes() ? 'Для версии выбранной сборки' : 'Для выбранной сборки';
      $('#kFit', el).dataset.tip = isRes() ? 'Показывать только то, что подходит версии Minecraft выбранной сборки' : 'Показывать только подходящее выбранной сборке (версия и загрузчик)';
      $('#kLoaderLine', el).classList.toggle('hidden', isRes());
      $('.dock', el).classList.toggle('hidden', st.kind === 'modpack');
      $('#kq', el).placeholder = 'Поиск ' + KIND_WORD[st.kind];
      $('#kCat', el).innerHTML = KIND_CATS[st.kind].map(([v, l]) => `<button class="chip ${st.category === v ? 'on' : ''}" data-c="${v}">${l}</button>`).join('');
      $('#kHint', el).innerHTML = st.kind === 'shader' ? `<div class="panel pad glass" style="display:flex;gap:14px;align-items:center"><div class="grow muted" style="line-height:1.45">Шейдеры работают через мод <b style="color:var(--text)">Iris Shaders</b> (Fabric, Quilt, NeoForge) или OptiFine. Установите его на вкладке «Моды», затем включите шейдер в игре: Настройки → Шейдеры.</div><button class="btn" id="kIris">Найти Iris</button></div>` : '';
      const ib = $('#kIris', el); if (ib) ib.onclick = () => { st.kind = 'mod'; st.q = 'Iris Shaders'; st.category = ''; rerender(); };
    };
    applyKind();
    const res = $('#kRes', el); let hits = [], total = 0;
    const key = (id) => st.kind === 'modpack' ? 'pack:' + id : st.target + ':' + st.kind + ':' + id;
    const drawCards = () => {
      res.innerHTML = hits.map(h => {
        const done = st.installed[key(h.id)];
        return `<div class="proj glass" data-id="${esc(h.id)}">${h.icon ? `<img src="${esc(h.icon)}" alt="" loading="lazy">` : '<div class="ph"></div>'}
        <div class="grow"><h3>${esc(h.title)} <span class="muted" style="font-weight:400;font-size:13px">от ${esc(h.author || '—')}</span></h3><p>${esc(h.description)}</p>
          <div class="meta"><span>${ic('download')} ${fmtNum(h.downloads)}</span><span>${ic('star')} ${fmtNum(h.follows)}</span>${h.categories.slice(0, 3).map(c => `<span class="badge gray">${esc(c)}</span>`).join('')}<span class="faint">${h.versions.slice(-3).map(esc).join(', ')}${h.versions.length > 3 ? '…' : ''}</span></div></div>
        <div class="side"><button class="btn ${done ? '' : 'primary'}" data-a="inst" ${done === 'busy' ? 'disabled' : ''}>${done === 'busy' ? '<span class="spinner"></span> Установка…' : done === 'ok' ? `${ic('check')} Установлено` : done === 'err' ? 'Повторить' : `${ic('download')} ${st.kind === 'modpack' ? 'Установить сборку' : 'Установить'}`}</button></div></div>`;
      }).join('') + (hits.length < total ? `<button class="btn" id="kMore" style="align-self:center">Показать ещё (${hits.length} из ${total})</button>` : '');
    };
    const load = async (reset = false) => {
      const my = ++this.token; if (reset) { st.offset = 0; hits = []; res.innerHTML = '<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>'; }
      const e = effective();
      const r = await api('mods:search', { type: st.kind, query: st.q, loader: e.loader, mc: e.mc, category: st.category, sort: st.sort, offset: st.offset, limit: 20 });
      if (my !== this.token || SML.current !== 'mods') return;
      if (r.ok === false) { res.innerHTML = `<div class="error-box glass">${ic('stop')}<div><b>Не удалось загрузить каталог</b><div class="muted">${esc(r.error)}</div></div><button class="btn" id="kRetry" style="margin-left:auto">Повторить</button></div>`; const rt = $('#kRetry', el); if (rt) rt.onclick = () => load(true); return; }
      hits = hits.concat(r.hits); total = r.total; st.offset = hits.length;
      if (!hits.length) res.innerHTML = `<div class="empty glass">${ic('search')}<b>Ничего не найдено</b>Измените запрос или отключите фильтр «${isRes() ? 'Для версии выбранной сборки' : 'Для выбранной сборки'}»</div>`; else drawCards();
    };
    $('#kq', el).oninput = debounce((e) => { st.q = e.target.value; load(true); }, 350);
    $('#kFit', el).onclick = (e) => { st.fit = !st.fit; e.currentTarget.classList.toggle('on', st.fit); load(true); };
    $('#kLoader', el).onclick = (e) => { const b = e.target.closest('[data-l]'); if (!b) return; st.loader = st.loader === b.dataset.l ? null : b.dataset.l; st.fit = false; $('#kFit', el).classList.remove('on'); $$('#kLoader .chip', el).forEach(x => x.classList.toggle('on', x.dataset.l === st.loader)); load(true); };
    $('#kCat', el).onclick = (e) => { const b = e.target.closest('[data-c]'); if (!b) return; st.category = b.dataset.c; $$('#kCat .chip', el).forEach(x => x.classList.toggle('on', x === b)); load(true); };
    res.onclick = async (e) => {
      if (e.target.closest('#kMore')) return load(false);
      const card = e.target.closest('.proj'); const b = e.target.closest('[data-a=inst]'); if (!card || !b) return;
      const k = key(card.dataset.id); if (st.installed[k] === 'busy') return;
      if (st.kind === 'modpack') {
        const title = $('h3', card).firstChild.textContent.trim();
        st.installed[k] = 'busy'; drawCards();
        const r = await api('packs:install', card.dataset.id, title);
        if (r.ok === false) { st.installed[k] = 'err'; toast('Не удалось установить сборку: ' + r.error, 'err', 7000); if (SML.current === 'mods') drawCards(); return; }
        st.installed[k] = 'ok'; SML.instances = r.list; bus.emit('instances'); toast(`Сборка «${r.instance.name}» установлена`, 'ok'); go('instance', { id: r.instance.id }); return;
      }
      const i = inst(); if (!i) return toast('Сначала создайте сборку', 'err');
      if (isRes()) {
        st.installed[k] = 'busy'; drawCards();
        const r = await api('res:install', st.target, st.kind, card.dataset.id);
        if (r.ok === false) { st.installed[k] = 'err'; toast('Не удалось установить: ' + r.error, 'err', 6000); }
        else { st.installed[k] = 'ok'; toast(`${st.kind === 'shader' ? 'Шейдер' : 'Текстур-пак'} установлен: ${r.files[0]}`, 'ok'); }
        if (SML.current === 'mods') drawCards(); return;
      }
      if (i.loader === 'vanilla') return toast('У сборки нет загрузчика модов — выберите Fabric, Quilt, Forge или NeoForge', 'err');
      st.installed[k] = 'busy'; drawCards();
      const r = await api('mods:install', st.target, 'modrinth', card.dataset.id);
      if (r.ok === false) { st.installed[k] = 'err'; toast('Не удалось установить: ' + r.error, 'err', 6000); }
      else { st.installed[k] = 'ok'; const deps = r.plan.filter(p => p.dependency).length; toast(r.files.length ? `Установлено: ${r.files.length} файл(ов)${deps ? `, включая ${deps} зависимост.` : ''}` : 'Этот мод уже установлен', 'ok'); }
      if (SML.current === 'mods') drawCards();
    };
    $('#kKind', el).onclick = (e) => { const b = e.target.closest('[data-k]'); if (!b || st.kind === b.dataset.k) return; st.kind = b.dataset.k; st.category = ''; $$('#kKind button', el).forEach(x => x.classList.toggle('on', x === b)); applyKind(); load(true); };
    this.cleanups = [bus.on('instances', () => SML.current === 'mods' && st.kind === 'mod' && !inst() && rerender()), sml.on('mods:progress', (p) => { const b = $('.proj .btn[disabled]', el); if (b && st.kind === 'modpack') b.innerHTML = `<span class="spinner"></span> ${p.percent}%`; })];
    load(true);
  },
  leave() { this.token++; this.cleanups.forEach(f => f()); this.cleanups = []; }
};
