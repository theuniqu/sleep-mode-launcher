/* Страница отдельной сборки: Обзор / Моды / Настройки / Скриншоты. */
SML.pages.instance = {
  nav: 'library', cleanups: [], sub: [],
  render(el, { id, tab }) {
    const inst = instById(id);
    if (!inst) { el.innerHTML = `<div class="empty glass">${ic('grid')}<b>Сборка не найдена</b><button class="btn" id="b">К списку сборок</button></div>`; $('#b', el).onclick = () => go('library', {}, { replace: true }); return; }
    this.id = id; const st = this.st = this.st && this.st.id === id ? this.st : { id, tab: tab || 'overview', modQ: '', modF: 'all' };
    if (tab) st.tab = tab;
    const tabs = [['overview', t('Обзор')], ['mods', t('Моды')], ['worlds', 'Миры'], ['resources', 'Ресурсы'], ['settings', t('Настройки')], ['shots', t('Скриншоты')]];
    el.innerHTML = `<div class="i-head glass"><div class="cover" style="background-image:${coverFull(inst)}"></div>
        <img class="ico" src="${iconOf(inst)}" alt=""><div class="grow"><button class="btn sm" id="iBack" style="margin-bottom:10px">${ic('back')} ${t('Сборки')}</button>
        <h1>${esc(inst.name)}</h1><div class="tags" style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap"><span class="badge">Minecraft ${esc(inst.version)}</span><span class="badge">${LOADER_NAMES[inst.loader]}${inst.loaderVersion ? ' ' + esc(inst.loaderVersion) : ''}</span><span id="iStat"></span></div></div>
        <div class="hero-actions"><button class="btn icon" id="iFav" data-tip="В избранное">${ic('star')}</button><button class="btn icon" id="iMore">${ic('more')}</button><button class="play" id="iPlay"><span class="fill"></span><span class="lbl"></span></button></div></div>
      <div id="iProg"></div>
      <div class="tabs">${tabs.map(([v, l]) => `<button class="tab ${st.tab === v ? 'on' : ''}" data-t="${v}">${l}</button>`).join('')}</div><div id="iBody" style="display:flex;flex-direction:column;gap:16px"></div>`;
    $('#iBack', el).onclick = () => back();
    $('#iFav', el).style.color = inst.favorite ? '#ffd60a' : '';
    $('#iFav', el).onclick = () => saveInstance({ id, favorite: !inst.favorite });
    $('#iMore', el).onclick = (e) => { const r = e.currentTarget.getBoundingClientRect(); instanceMenu(r.left - 120, r.bottom + 6, inst, { onChange: () => go('library', {}, { replace: true }) }); };
    const stat = { value: null }, tgt = { versionId: inst.version, loader: inst.loader, instanceId: id };
    const paint = () => {
      const m = playButtonModel(id, stat.value), b = $('#iPlay', el); if (!b) return;
      b.className = 'play ' + m.cls; b.disabled = !!m.off; $('.lbl', b).textContent = m.label; $('.fill', b).style.width = (m.pct || 0) + '%';
      $('#iStat', el).innerHTML = statusBadge(inst);
      $('#iProg', el).innerHTML = SML.game.state === 'preparing' && SML.game.instanceId === id ? progressHtml() : '';
      if ($('#gprog', el)) { this.unprog && this.unprog(); this.unprog = bindProgress(el); }
    };
    $('#iPlay', el).onclick = () => launch(id);
    paint(); playStatus(tgt).then(s => { stat.value = s; paint(); });
    $('.tabs', el).onclick = (e) => { const b = e.target.closest('[data-t]'); if (!b) return; st.tab = b.dataset.t; $$('.tab', el).forEach(x => x.classList.toggle('on', x === b)); this.drawTab(); };
    this.el = el; this.inst = inst; this.drawTab();
    this.cleanups = [bus.on('game', paint), bus.on('progress', () => { const b = $('#iPlay', el); if (b && SML.game.state === 'preparing' && SML.game.instanceId === id) { $('.lbl', b).textContent = `Подготовка — ${SML.game.pct}%`; $('.fill', b).style.width = SML.game.pct + '%'; } }), bus.on('instances', () => { if (SML.current === 'instance' && instById(id)) { const t0 = st.tab; if (t0 === 'overview' || t0 === 'settings') rerender(); else { const i = instById(id); $('h1', el).textContent = i.name; } } })];
  },
  drawTab() {
    this.sub.forEach(f => f()); this.sub = [];
    const body = $('#iBody', this.el), inst = this.inst, st = this.st; body.innerHTML = '';
    ({ overview: this.overview, mods: this.mods, worlds: this.worlds, resources: this.resources, settings: this.settings, shots: this.shots })[st.tab].call(this, body, inst);
  },
  async overview(body, inst) {
    body.innerHTML = `<div class="info-grid"><div class="stat glass"><label>Время в игре</label><b>${fmtPlay(inst.playedMs)}</b></div><div class="stat glass"><label>Последний запуск</label><b style="font-size:18px">${ago(inst.lastPlayed)}</b></div><div class="stat glass"><label>Установлено модов</label><b id="oMods">…</b></div></div>
      <div class="panel glass" id="oInfo"></div>${inst.notes ? `<div class="panel pad glass"><b>Заметки</b><p class="muted" style="margin-top:6px">${esc(inst.notes)}</p></div>` : ''}`;
    const [mods, rec] = await Promise.all([api('mods:list', inst.id, false), api('java:recommend', inst.version, inst.loader).catch(() => ({}))]);
    if (SML.current !== 'instance' || this.st.tab !== 'overview') return;
    $('#oMods', body).textContent = (mods.mods || []).filter(m => m.enabled).length;
    $('#oInfo', body).innerHTML = [['Нужная Java', rec.java ? 'Java ' + rec.java : '—'], ['Память (рекомендуется)', rec.recMb ? fmtGb(rec.recMb) : '—'], ['Память (выделено)', fmtGb(inst.ramMb || SML.S.ramMb)], ['Создана', fmtDate(inst.created)], ['Папка', 'instances/' + inst.id.slice(0, 8) + '…']].map(([k, v]) => `<div class="row"><b>${k}</b><span class="muted">${esc(v)}</span></div>`).join('');
  },
  async mods(body, inst) {
    const st = this.st; let mods = [], upd = {};
    if (inst.loader === 'vanilla') { body.innerHTML = `<div class="empty glass">${ic('cube')}<b>У этой сборки нет загрузчика модов</b>Выберите Fabric, Quilt, Forge или NeoForge в настройках сборки<button class="btn primary" id="toSet">Открыть настройки</button></div>`; $('#toSet', body).onclick = () => { st.tab = 'settings'; rerender(); }; return; }
    body.innerHTML = `<div class="head-tools" style="justify-content:space-between"><div class="chips" id="mChips">${[['all', 'Все'], ['on', 'Включённые'], ['off', 'Отключённые'], ['upd', 'С обновлениями']].map(([v, l]) => `<button class="chip ${st.modF === v ? 'on' : ''}" data-f="${v}">${l}</button>`).join('')}</div>
      <div class="head-tools"><div class="search">${ic('search')}<input class="field" id="mQ" placeholder="Поиск по модам" value="${esc(st.modQ)}"></div><button class="btn" id="mCheck">${ic('refresh')} Проверить обновления</button><button class="btn primary" id="mAdd">${ic('plus')} Добавить моды</button></div></div><div class="panel glass" id="mList"><div class="skeleton" style="margin:14px 0"></div></div>`;
    const list = $('#mList', body);
    const draw = () => {
      const q = st.modQ.toLowerCase();
      const rows = mods.filter(m => (!q || ((m.info && m.info.title || '') + m.file).toLowerCase().includes(q)) && (st.modF === 'all' || (st.modF === 'on' ? m.enabled : st.modF === 'off' ? !m.enabled : !!upd[m.file])));
      list.innerHTML = rows.length ? rows.map(m => `<div class="mod ${m.enabled ? '' : 'off'}" data-f="${esc(m.file)}">${m.info && m.info.icon ? `<img src="${esc(m.info.icon)}" alt="">` : '<div class="ph"></div>'}
        <div class="grow"><b>${esc(m.info ? m.info.title : m.file.replace(/\.jar(\.disabled)?$/, ''))}</b><span class="muted" style="font-size:12.5px">${m.info ? esc(m.info.version) + ' · ' : ''}${fmtBytes(m.size)}</span></div>
        ${upd[m.file] ? `<button class="badge warn" data-a="upd" data-tip="Обновить до ${esc(upd[m.file].version)}">Доступно обновление</button>` : ''}
        <label class="switch sm" data-tip="${m.enabled ? 'Отключить' : 'Включить'}"><input type="checkbox" data-a="tog" ${m.enabled ? 'checked' : ''}><i></i></label><button class="btn sm icon" data-a="del" data-tip="Удалить">${ic('trash')}</button></div>`).join('')
        : `<div class="empty">${ic('cube')}<b>${mods.length ? 'Ничего не найдено' : 'Модов пока нет'}</b>${mods.length ? '' : 'Нажмите «Добавить моды», чтобы найти их в каталоге Modrinth'}</div>`;
    };
    const load = async () => { const r = await api('mods:list', inst.id); if (SML.current !== 'instance' || st.tab !== 'mods') return; if (r.ok === false) { list.innerHTML = `<div class="error-box glass">${esc(r.error)}</div>`; return; } mods = r.mods; draw(); };
    await load();
    $('#mQ', body).oninput = debounce((e) => { st.modQ = e.target.value; draw(); }, 120);
    $('#mChips', body).onclick = (e) => { const b = e.target.closest('[data-f]'); if (!b) return; st.modF = b.dataset.f; $$('#mChips .chip', body).forEach(x => x.classList.toggle('on', x === b)); draw(); };
    $('#mAdd', body).onclick = () => go('mods', { target: inst.id });
    $('#mCheck', body).onclick = async (e) => {
      const b = e.currentTarget; b.disabled = true; b.innerHTML = '<span class="spinner"></span> Проверка…';
      const r = await api('mods:updates', inst.id); b.disabled = false; b.innerHTML = `${ic('refresh')} Проверить обновления`;
      if (r.ok === false) return toast('Не удалось проверить: ' + r.error, 'err');
      upd = r.updates; draw(); const n = Object.keys(upd).length; toast(n ? `Найдено обновлений: ${n}` : 'Все моды актуальны', n ? 'info' : 'ok');
    };
    list.onclick = async (e) => {
      const row = e.target.closest('.mod'); if (!row) return; const file = row.dataset.f, a = e.target.closest('[data-a]'); if (!a) return;
      if (a.dataset.a === 'tog') { const r = await api('mods:toggle', inst.id, file); if (r.ok === false) { toast(r.error, 'err'); } await load(); }
      else if (a.dataset.a === 'del') { const ok = await confirmDialog({ title: 'Удалить мод?', danger: true, confirm: 'Удалить', text: `Файл «${esc(file)}» будет удалён.` }); if (ok) { await api('mods:remove', inst.id, file); toast('Мод удалён', 'ok'); await load(); } }
      else if (a.dataset.a === 'upd') { a.innerHTML = '<span class="spinner"></span>'; const r = await api('mods:update', inst.id, file, upd[file]); if (r.ok === false) toast(r.error, 'err'); else { delete upd[file]; toast('Мод обновлён', 'ok'); } await load(); }
    };
  },
  async settings(body, inst) {
    let loaderList = [];
    const rec = await api('java:recommend', inst.version, inst.loader).catch(() => ({}));
    if (inst.loader !== 'vanilla') { const r = await api('loader:versions', inst.loader, inst.version); loaderList = r.ok ? r.list : []; }
    if (SML.current !== 'instance' || this.st.tab !== 'settings') return;
    body.innerHTML = `<div class="panel glass">
      <div class="row"><div><b>Название, версия, загрузчик</b><span class="hint">Minecraft ${esc(inst.version)} · ${LOADER_NAMES[inst.loader]}</span></div><div class="ctl"><button class="btn" id="sEdit">${ic('edit')} Изменить</button></div></div>
      ${inst.loader !== 'vanilla' ? `<div class="row"><div><b>Версия загрузчика</b><span class="hint">Автоматически — последняя стабильная; при выходе новой появится кнопка «Обновить»</span></div><div class="ctl"><button class="dd" id="sLoader"></button></div></div>` : ''}
      <div class="row"><div><b>Профиль графики</b><span class="hint" id="sGfxHint"></span></div><div class="seg" id="sGfx">${[['low', 'Слабый ПК'], ['medium', 'Средний'], ['max', 'Максимум']].map(([v, l]) => `<button data-v="${v}" class="${inst.gfx === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <div class="row"><div><b>Оперативная память</b><span class="hint" id="sRamHint"></span></div><div class="ctl" style="width:340px"><input type="range" id="sRam" min="1024" max="16384" step="512"><label class="switch sm" data-tip="Использовать общую настройку"><input type="checkbox" id="sRamAuto"><i></i></label></div></div>
      <div class="row"><div><b>Java</b><span class="hint" id="sJavaHint">Нужна Java ${rec.java || '?'} — выбирается автоматически</span></div><div class="ctl"><input class="field" id="sJava" placeholder="Авто (путь к java.exe)" value="${esc(inst.javaPath || '')}"></div></div>
      <div class="row"><div><b>Аргументы JVM</b><span class="hint">Пусто — общие настройки или рекомендуемые</span></div><div class="ctl"><input class="field" id="sJvm" style="width:320px" placeholder="${esc((rec.jvm || []).slice(0, 2).join(' '))}…" value="${esc(inst.jvmArgs || '')}"><button class="btn sm" id="sJvmRec">Рекомендуемые</button></div></div>
      <div class="row"><div><b>Заметки</b></div><div class="ctl"><input class="field" id="sNotes" style="width:320px" maxlength="300" value="${esc(inst.notes || '')}"></div></div></div>
      <div class="panel glass"><div class="row"><div><b>Проверить и восстановить файлы</b><span class="hint">Сверяет контрольные суммы и докачивает повреждённое, затем запускает игру</span></div><div class="ctl"><button class="btn" id="sRepair">${ic('refresh')} Проверить</button></div></div>
      <div class="row"><div><b>Папка сборки</b></div><div class="ctl"><button class="btn" id="sFolder">${ic('folder')} Открыть</button></div></div>
      <div class="row"><div><b style="color:var(--err)">Удалить сборку</b><span class="hint">Это действие нельзя отменить</span></div><div class="ctl"><button class="btn danger" id="sDel">${ic('trash')} Удалить</button></div></div></div>`;
    const save = (p) => saveInstance({ id: inst.id, ...p }).catch(e => toast(e.message, 'err'));
    $('#sEdit', body).onclick = () => openCreateInstance(inst);
    const GFX_NAME = { low: 'Слабый ПК', medium: 'Средний', max: 'Максимум' };
    api('gfx:recommend').then(r => { const h = $('#sGfxHint', body); if (h) h.textContent = `Записывает настройки в options.txt сборки. Рекомендуем для вашего ПК (${r.ramGb} ГБ ОЗУ, ${r.cores} потоков): «${GFX_NAME[r.profile]}»`; });
    $('#sGfx', body).onclick = async (e) => {
      const b = e.target.closest('button'); if (!b) return;
      const r = await api('gfx:apply', inst.id, b.dataset.v); if (r.ok === false) return toast(r.error, 'err');
      SML.instances = r.instances; bus.emit('instances'); $$('#sGfx button', body).forEach(x => x.classList.toggle('on', x === b)); toast(`Профиль «${GFX_NAME[b.dataset.v]}» применён (${r.params} параметров)`, 'ok');
    };
    if ($('#sLoader', body)) dropdown($('#sLoader', body), [{ value: '', label: 'Автоматически (последняя стабильная)' }, ...loaderList.map(l => ({ value: l.version, label: l.version + (l.stable ? '' : ' (нестабильная)') }))], inst.loaderVersion || '', v => save({ loaderVersion: v || null }));
    const ram = $('#sRam', body), auto = $('#sRamAuto', body), hint = $('#sRamHint', body);
    const showRam = () => { ram.disabled = auto.checked; hint.textContent = auto.checked ? `Общая настройка: ${fmtGb(SML.S.ramMb)}${rec.recMb ? ' · рекомендуется ' + fmtGb(rec.recMb) : ''}` : `${fmtGb(+ram.value)}${rec.minMb && +ram.value < rec.minMb ? ' — меньше минимума ' + fmtGb(rec.minMb) : ''}`; };
    ram.value = inst.ramMb || SML.S.ramMb; auto.checked = !inst.ramMb; showRam();
    ram.oninput = showRam; ram.onchange = () => save({ ramMb: +ram.value }); auto.onchange = () => { showRam(); save({ ramMb: auto.checked ? null : +ram.value }); };
    $('#sJava', body).onchange = async (e) => { const v = e.target.value.trim(); if (v) { const r = await api('java:probe', v); if (!r.ok) { toast('Java не запускается: ' + (r.error || ''), 'err'); return; } toast('Java ' + r.major + ' принята', 'ok'); } save({ javaPath: v || null }); };
    $('#sJvm', body).onchange = (e) => save({ jvmArgs: e.target.value });
    $('#sJvmRec', body).onclick = () => { $('#sJvm', body).value = (rec.jvm || []).join(' '); save({ jvmArgs: $('#sJvm', body).value }); };
    $('#sNotes', body).onchange = (e) => save({ notes: e.target.value });
    $('#sRepair', body).onclick = () => launch(inst.id, { repair: true });
    $('#sFolder', body).onclick = () => api('inst:openFolder', inst.id);
    $('#sDel', body).onclick = async () => { if (await deleteInstanceFlow(inst)) go('library', {}, { replace: true }); };
  },
  async resources(body, inst) {
    const st = this.st; body.innerHTML = '<div class="skeleton"></div>';
    const SEC = [['shader', 'Шейдеры', 'Нужен мод Iris Shaders или OptiFine'], ['resourcepack', 'Текстур-паки', 'Включаются в игре: Настройки → Наборы ресурсов']];
    const load = async () => {
      const r = await api('res:list', inst.id); if (SML.current !== 'instance' || st.tab !== 'resources') return;
      if (r.ok === false) { body.innerHTML = `<div class="error-box glass">${esc(r.error)}</div>`; return; }
      body.innerHTML = SEC.map(([k, title, hint]) => `<div class="section-title">${title}<button class="btn sm" data-add="${k}" style="margin-left:auto">${ic('plus')} Найти в Modrinth</button></div><div class="panel glass">${r[k].length ? r[k].map(f => `<div class="mod" data-k="${k}" data-f="${esc(f.file)}"><div class="grow"><b>${esc(f.file)}</b><span class="muted" style="font-size:12.5px">${f.dir ? 'папка' : fmtBytes(f.size)}</span></div><button class="btn sm icon" data-a="rm" data-tip="Удалить">${ic('trash')}</button></div>`).join('') : `<div class="empty">${ic('image')}<b>Пока пусто</b>${hint}</div>`}</div>`).join('');
    };
    await load();
    body.onclick = async (e) => {
      const add = e.target.closest('[data-add]'); if (add) return go('mods', { target: inst.id, kind: add.dataset.add });
      const a = e.target.closest('[data-a=rm]'); if (!a) return; const row = a.closest('.mod');
      if (!(await confirmDialog({ title: 'Удалить файл?', danger: true, confirm: 'Удалить', text: `«${esc(row.dataset.f)}» будет удалён.` }))) return;
      const r = await api('res:remove', inst.id, row.dataset.k, row.dataset.f); if (r.ok === false) return toast(r.error, 'err'); toast('Удалено', 'ok'); load();
    };
  },
  async worlds(body, inst) {
    const st = this.st; body.innerHTML = '<div class="skeleton"></div>';
    const running = () => SML.game.state !== 'idle' && SML.game.instanceId === inst.id;
    const load = async () => {
      const r = await api('worlds:list', inst.id); if (SML.current !== 'instance' || st.tab !== 'worlds') return;
      if (r.ok === false) { body.innerHTML = `<div class="error-box glass">${esc(r.error)}</div>`; return; }
      body.innerHTML = `<div class="section-title">Миры</div><div class="panel glass">${r.worlds.length ? r.worlds.map(w => `<div class="mod" data-w="${esc(w.name)}"><div class="grow"><b>${esc(w.name)}</b><span class="muted" style="font-size:12.5px">изменён ${ago(w.modified)}</span></div><button class="btn sm" data-a="bk">${ic('download')} Создать копию</button></div>`).join('')
        : `<div class="empty">${ic('folder')}<b>Миров пока нет</b>Они появятся здесь после первой игры в этой сборке</div>`}</div>
        <div class="section-title">Резервные копии${SML.S.autoBackup ? ' <span class="badge ok">автокопии включены</span>' : ''}</div><div class="panel glass">${r.backups.length ? r.backups.map(b => `<div class="mod" data-f="${esc(b.file)}"><div class="grow"><b>${esc(b.world)}</b><span class="muted" style="font-size:12.5px">${fmtDate(b.time)} · ${fmtBytes(b.size)}</span></div><button class="btn sm" data-a="rs">Восстановить</button><button class="btn sm icon" data-a="rm" data-tip="Удалить копию">${ic('trash')}</button></div>`).join('')
        : `<div class="empty">${ic('folder')}<b>Копий пока нет</b>Они создаются автоматически после игры или кнопкой «Создать копию»</div>`}</div>`;
    };
    await load();
    body.onclick = async (e) => {
      const a = e.target.closest('[data-a]'); if (!a) return; const row = a.closest('.mod');
      if (a.dataset.a === 'bk') { a.disabled = true; a.innerHTML = '<span class="spinner"></span> Копирование…'; const r = await api('worlds:backup', inst.id, row.dataset.w); toast(r.ok === false ? 'Ошибка: ' + r.error : 'Копия создана', r.ok === false ? 'err' : 'ok'); }
      else if (a.dataset.a === 'rs') {
        if (running()) return toast('Закройте игру перед восстановлением', 'err');
        if (!(await confirmDialog({ title: 'Восстановить мир?', confirm: 'Восстановить', text: 'Текущее состояние мира будет заменено. Перед этим лаунчер сохранит его отдельной копией, так что вернуться можно.' }))) return;
        a.disabled = true; a.innerHTML = '<span class="spinner"></span>'; const r = await api('worlds:restore', inst.id, row.dataset.f); toast(r.ok === false ? 'Ошибка: ' + r.error : `Мир «${r.world}» восстановлен`, r.ok === false ? 'err' : 'ok');
      } else if (a.dataset.a === 'rm') { if (!(await confirmDialog({ title: 'Удалить копию?', danger: true, confirm: 'Удалить', text: 'Файл копии будет удалён.' }))) return; await api('worlds:deleteBackup', inst.id, row.dataset.f); toast('Копия удалена', 'ok'); }
      if (SML.current === 'instance' && st.tab === 'worlds') load();
    };
  },
  shots(body, inst) { this.sub.push(mountShots(body, { instanceId: inst.id })); },
  leave() { this.cleanups.forEach(f => f()); this.cleanups = []; this.sub.forEach(f => f()); this.sub = []; if (this.unprog) this.unprog(); this.unprog = null; }
};
