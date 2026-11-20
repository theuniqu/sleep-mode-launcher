/* Настройки: оформление, язык, память, пути, JVM, Java Manager, ключи API, диск. */
const THEMES = [
  { id: 'helios', name: 'Helios', theme: 'dark', accent: '#D2A6D4', hue: 300, sat: 8 },
  { id: 'night', name: 'Ночной лес', theme: 'dark', accent: '#5FE3A0', hue: 150, sat: 16 },
  { id: 'dawn', name: 'Рассвет', theme: 'dark', accent: '#FFB454', hue: 22, sat: 18 },
  { id: 'nether', name: 'Незер', theme: 'dark', accent: '#FF6A3D', hue: 4, sat: 24 },
  { id: 'end', name: 'Энд', theme: 'dark', accent: '#B388FF', hue: 265, sat: 20 },
  { id: 'deep', name: 'Глубокая тьма', theme: 'dark', accent: '#3FD0FF', hue: 200, sat: 20 },
  { id: 'taiga', name: 'Тайга', theme: 'dark', accent: '#9FD8FF', hue: 212, sat: 14 },
  { id: 'graphite', name: 'Графит', theme: 'dark', accent: '#E8E8EC', hue: 0, sat: 0 }
];
const themeBg = (h, s) => `linear-gradient(135deg, hsl(${h} ${Math.max(s, 10)}% 44%), hsl(${h} ${s}% 12%))`;
const ACCENTS = ['#D2A6D4', '#FFB454', '#FF6A3D', '#B388FF', '#3FD0FF', '#9FD8FF'];
function applyAppearance() {
  const S = SML.S, dark = S.theme === 'dark' || (S.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.body.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.style.setProperty('--accent', S.accent);
  document.documentElement.style.setProperty('--bgh', String(S.bgHue ?? 300)); document.documentElement.style.setProperty('--bgs', (S.bgSat ?? 8) + '%');
  document.documentElement.lang = S.language || 'ru';
  document.body.classList.toggle('noanim', S.animations === false);
  // режим для слабых ПК: авто — по числу ядер и памяти
  const weak = (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4;
  document.body.classList.toggle('lowfx', S.lowPower === 'on' || ((S.lowPower || 'auto') === 'auto' && weak));
  applyLiveWallpaper();
}
/* Живые обои: анимированный градиент (CSS, почти без нагрузки) или своё видео. Ставятся на паузу, когда окно скрыто или идёт игра. */
function applyLiveWallpaper() {
  const S = SML.S, wp = $('#wallpaper'); if (!wp) return;
  const mode = S.animations === false ? 'off' : (S.liveWallpaper || 'off');
  wp.classList.toggle('live', mode === 'aurora');
  let v = $('#wpVideo');
  if (mode === 'video' && S.wallpaperVideo) {
    if (!v) { v = document.createElement('video'); v.id = 'wpVideo'; v.muted = true; v.loop = true; v.playsInline = true; wp.appendChild(v); }
    const src = 'file:///' + S.wallpaperVideo.replace(/\\/g, '/');
    if (v.dataset.src !== src) { v.dataset.src = src; v.src = src; }
    syncLiveState();
  } else if (v) { v.pause(); v.removeAttribute('src'); v.load(); v.remove(); }
  syncLiveState();
}
function syncLiveState() {
  const idle = document.hidden || SML.game.state === 'running';
  document.body.classList.toggle('paused', idle);
  const v = $('#wpVideo'); if (v) { if (idle) v.pause(); else v.play().catch(() => {}); }
}
document.addEventListener('visibilitychange', syncLiveState);
bus.on('game', syncLiveState);

matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => SML.S.theme === 'auto' && applyAppearance());

SML.pages.settings = {
  title: 'Настройки', icon: 'gear', key: '6', cleanups: [],
  async render(el) {
    const S = SML.S, info = await api('app:info'); if (SML.current !== 'settings') return;
    const maxRam = Math.max(2048, Math.floor(info.memTotal / 1048576 / 512) * 512);
    el.innerHTML = `<div class="page-head"><h2 class="title">${t('Настройки')}</h2></div>
      <div class="section-title">Профили</div><div class="panel glass" id="pfPanel"></div>
      <div class="section-title">Оформление</div><div class="panel glass">
        <div class="row" style="align-items:flex-start"><div><b>Темы</b><span class="hint">Готовые наборы: цвет фона и акцент одним нажатием; ниже всё можно настроить под себя</span></div><div class="themes" id="tThemes">${THEMES.map(x => `<button data-id="${x.id}" class="theme ${S.themePreset === x.id ? 'on' : ''}"><i style="background-image:${themeBg(x.hue, x.sat)}"><u style="background:${x.accent}"></u></i><span>${x.name}</span></button>`).join('')}</div></div>
        <div class="row"><div><b>${t('Тема')}</b><span class="hint">Тёмная по умолчанию</span></div><div class="seg" id="tSeg">${[['light', 'Светлая'], ['dark', 'Тёмная'], ['auto', 'Авто']].map(([v, l]) => `<button data-v="${v}" class="${S.theme === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>
        <div class="row"><div><b>${t('Акцентный цвет')}</b></div><div class="dots" id="tAcc">${ACCENTS.map(c => `<button data-c="${c}" style="background:${c}" class="${S.accent.toLowerCase() === c.toLowerCase() ? 'on' : ''}"></button>`).join('')}<input type="color" id="tCol" value="${esc(S.accent)}" data-tip="Свой цвет"></div></div>
        <div class="row"><div><b>Фон</b><span class="hint">Оттенок и насыщенность фона лаунчера</span></div><div class="ctl" style="flex-direction:column;gap:10px;align-items:stretch;width:260px"><input type="range" class="hue" id="bgHue" min="0" max="360" value="${S.bgHue ?? 300}"><input type="range" id="bgSat" min="0" max="45" value="${S.bgSat ?? 8}"></div></div>
        <div class="row"><div><b>${t('Язык интерфейса')}</b><span class="hint">Перевод меню и основных действий; остальной текст — на русском</span></div><div class="ctl"><button class="dd" id="tLang"></button></div></div></div>
      <div class="section-title">Игра</div><div class="panel glass">
        <div class="row"><div><b data-tip="Приоритет: память, заданная в сборке → эта настройка → автоподбор лаунчера">${t('Оперативная память')}</b><span class="hint" id="gRamHint"></span></div><div class="ctl" style="width:340px"><input type="range" id="gRam" min="1024" max="${maxRam}" step="512" value="${Math.min(S.ramMb, maxRam)}"></div></div>
        <div class="row"><div><b>Аргументы JVM (общие)</b><span class="hint">Для сборок без своих аргументов. Пусто — рекомендуемые под версию Java</span></div><div class="ctl"><input class="field" id="gJvm" style="width:340px" placeholder="-XX:+UseG1GC …" value="${esc(S.jvmArgs)}"></div></div>
        <div class="row"><div><b>${t('Путь установки')}</b><span class="hint mono" id="gPath">${esc(info.gameRoot)}</span></div><div class="ctl"><button class="btn" id="gPick">${ic('folder')} Выбрать</button><button class="btn" id="gOpen">Открыть</button></div></div></div>
      <div class="section-title">Производительность</div><div class="panel glass">
        <div class="row"><div><b>Умная настройка игры</b><span class="hint">Память подбирается автоматически: версия Minecraft, число модов, ваше ОЗУ и свободная память. Аргументы JVM — под версию Java</span></div><label class="switch"><input type="checkbox" id="pAuto" ${S.autoRam ? 'checked' : ''}><i></i></label></div>
        <div class="row"><div><b>Прятать лаунчер на время игры</b><span class="hint">Окно закрывается в трей и освобождает память, после игры возвращается само</span></div><label class="switch"><input type="checkbox" id="pHide" ${S.hideOnLaunch ? 'checked' : ''}><i></i></label></div>
        <div class="row"><div><b>Режим для слабых ПК</b><span class="hint">Без размытия, теней, анимаций и вращения скина. «Авто» включается на ПК с 4 ядрами и меньше или 4 ГБ памяти и меньше</span></div><button class="dd" id="pLow"></button></div>
        <div class="row"><div><b>Анимации интерфейса</b><span class="hint">Выключите, чтобы снизить нагрузку на слабом ПК</span></div><label class="switch"><input type="checkbox" id="pAnim" ${S.animations !== false ? 'checked' : ''}><i></i></label></div>
        <div class="row"><div><b>Живые обои</b><span class="hint">Работают, пока окно на виду; на паузе во время игры и в трее. Видео — без звука</span></div><div class="ctl"><button class="dd" id="pLive"></button><button class="btn sm hidden" id="pVideo">Выбрать видео</button></div></div></div>
      <div class="section-title">Discord</div><div class="panel glass">
        <div class="row"><div><b>Показывать, что я играю</b><span class="hint">В профиле Discord: «Играет в Sleep Mode Launcher» и где вы сейчас — в главном меню, в мире или на сервере</span></div><label class="switch"><input type="checkbox" id="dOn" ${S.discordRpc !== false ? 'checked' : ''}><i></i></label></div></div>
      <div class="section-title">Резервные копии миров</div><div class="panel glass">
        <div class="row"><div><b>Копировать миры после игры</b><span class="hint">Автоматически, только если мир изменился. Копии лежат в папке сборки (backups), восстановить можно на странице сборки → «Миры»</span></div><label class="switch"><input type="checkbox" id="bAuto" ${S.autoBackup ? 'checked' : ''}><i></i></label></div>
        <div class="row"><div><b>Сколько копий хранить</b><span class="hint">Старые удаляются автоматически (на каждый мир)</span></div><div class="ctl"><button class="dd" id="bKeep"></button></div></div></div>
      <div class="section-title">Обновления лаунчера</div><div class="panel glass">
        <div class="row"><div><b>Репозиторий GitHub с релизами</b><span class="hint">Формат владелец/имя. Лаунчер ищет в последнем релизе установщик Setup.exe с контрольной суммой SHA-256</span></div><div class="ctl"><input class="field" id="uRepo" style="width:240px" placeholder="owner/repo" value="${esc(S.updateRepo || '')}"><button class="btn" id="uCheck">Проверить</button></div></div>
        <div id="uResult"></div></div>
      <div class="section-title">Java</div><div class="panel glass" id="jPanel"></div>
      <div class="section-title">Моды</div><div class="panel glass">
        <div class="row"><div><b>Modrinth</b><span class="hint">Каталог модов подключён, ключ не нужен</span></div><span class="badge ok">Активно</span></div></div>
      <div class="section-title">Диагностика</div><div class="panel glass">
        <div class="row"><div><b>Проверить всё</b><span class="hint">Связь с Mojang, Modrinth и Java, место на диске, память, целостность установленных сборок</span></div><button class="btn primary" id="dRun">Проверить</button></div><div id="dRes"></div><div id="dProg"></div></div>
      <div class="section-title">Очистка</div><div class="panel glass">
        <div class="row"><div><b>Найти лишнее</b><span class="hint">Версии, библиотеки, ресурсы и Java, которые не нужны ни одной вашей сборке. Файлы сборок и миры не затрагиваются</span></div><button class="btn" id="cScan">Найти</button></div><div id="cRes"></div></div>
      <div class="section-title">Диск</div><div class="panel pad glass" id="dPanel"><div class="skeleton" style="min-height:60px"></div></div>
      <div class="section-title">О программе</div><div class="panel glass"><div class="row"><div><b>Sleep Mode Launcher ${esc(info.version)}</b><span class="hint">Данные: ${esc(info.dataDir)}</span></div><div class="ctl"><button class="btn" id="aCheck">${ic('refresh')} Обновить каталог версий</button></div></div></div>`;
    $('#tThemes', el).onclick = async (e) => {
      const b = e.target.closest('.theme'); if (!b) return; const x = THEMES.find(t0 => t0.id === b.dataset.id);
      await saveSettings({ theme: x.theme, accent: x.accent, bgHue: x.hue, bgSat: x.sat, themePreset: x.id }); applyAppearance();
      $$('#tThemes .theme', el).forEach(n => n.classList.toggle('on', n === b)); $$('#tSeg button', el).forEach(n => n.classList.toggle('on', n.dataset.v === x.theme));
      $('#bgHue', el).value = x.hue; $('#bgSat', el).value = x.sat; $$('#tAcc button', el).forEach(n => n.classList.toggle('on', n.dataset.c.toLowerCase() === x.accent.toLowerCase())); $('#tCol', el).value = x.accent; toast(`Тема «${x.name}»`, 'ok');
    };
    // ползунки фона: меняют фон сразу, сохраняются по отпусканию
    for (const id of ['bgHue', 'bgSat']) {
      $('#' + id, el).oninput = (e) => { document.documentElement.style.setProperty(id === 'bgHue' ? '--bgh' : '--bgs', id === 'bgHue' ? e.target.value : e.target.value + '%'); };
      $('#' + id, el).onchange = async (e) => { await saveSettings({ [id]: +e.target.value, themePreset: null }); $$('#tThemes .theme', el).forEach(n => n.classList.toggle('on', false)); };
    }
    $('#tSeg', el).onclick = async (e) => { const b = e.target.closest('button'); if (!b) return; await saveSettings({ theme: b.dataset.v }); applyAppearance(); $$('#tSeg button', el).forEach(x => x.classList.toggle('on', x === b)); };
    const setAcc = async (c) => { await saveSettings({ accent: c }); applyAppearance(); $$('#tAcc button', el).forEach(x => x.classList.toggle('on', x.dataset.c === c)); };
    $('#tAcc', el).onclick = (e) => { const b = e.target.closest('button'); if (b) setAcc(b.dataset.c); };
    $('#tCol', el).onchange = (e) => setAcc(e.target.value);
    dropdown($('#tLang', el), [{ value: 'ru', label: 'Русский' }, { value: 'en', label: 'English' }], S.language || 'ru', async v => { await saveSettings({ language: v }); applyAppearance(); buildSidebar(); rerender(); });
    const ram = $('#gRam', el), rh = () => { $('#gRamHint', el).textContent = `${fmtGb(+ram.value)} из ${fmtGb(Math.round(info.memTotal / 1048576))} в системе${+ram.value > info.memTotal / 1048576 * 0.75 ? ' — многовато, системе может не хватить' : ''}${SML.S.autoRam ? ' · сейчас подбирается автоматически' : ''}`; };
    rh(); ram.oninput = () => { rh(); if (SML.S.autoRam) $('#gRamHint', el).textContent += ' — автоподбор выключится'; };
    ram.onchange = async () => { const was = SML.S.autoRam; await saveSettings({ ramMb: +ram.value, autoRam: false }); const sw = $('#pAuto', el); if (sw) sw.checked = false; rh(); if (was) toast(`Память зафиксирована: ${fmtGb(+ram.value)}. Автоподбор выключен`, 'ok'); };
    $('#gJvm', el).onchange = (e) => saveSettings({ jvmArgs: e.target.value });
    $('#gOpen', el).onclick = () => api('app:openDataDir');
    $('#gPick', el).onclick = async () => { const r = await api('app:pickDir'); if (r && r.path) { await saveSettings({ gameDir: r.path }); toast('Путь изменён. Уже скачанное не переносится — файлы докачаются в новую папку', 'ok', 6000); rerender(); } };
    $('#aCheck', el).onclick = () => loadVersions(true);
    /* --- профили: добавить, выбрать, удалить --- */
    const drawProfiles = () => {
      const list = SML.acc.list, box = $('#pfPanel', el); if (!box) return;
      box.innerHTML = (list.length ? list.map(a => `<div class="row" data-id="${esc(a.id)}"><div style="display:flex;align-items:center;gap:14px"><div class="avatar" style="width:38px;height:38px">${esc((a.name || '?')[0].toUpperCase())}</div><div><b>${esc(a.name)}</b><span class="hint">${a.type === 'microsoft' ? 'Microsoft-аккаунт' : 'Офлайн-профиль'}</span></div></div><div class="ctl">${a.id === SML.acc.active ? '<span class="badge ok">Активный</span>' : '<button class="btn sm" data-a="use">Использовать</button>'}<button class="btn sm icon" data-a="del" data-tip="Удалить профиль">${ic('trash')}</button></div></div>`).join('')
        : '<div class="row"><div><b>Профилей пока нет</b><span class="hint">Создайте офлайн-профиль по нику или войдите через Microsoft</span></div></div>')
        + `<div class="row"><div><b>Добавить профиль</b><span class="hint">Офлайн по нику или лицензионный аккаунт Microsoft</span></div><div class="ctl"><button class="btn" id="pfSkin">Скин…</button><button class="btn primary" id="pfAdd">${ic('plus')} Новый профиль</button></div></div>
        <div class="row"><div><b>Вход через Microsoft</b><span class="hint">Пошаговая инструкция и проверка Client ID</span></div><button class="btn" id="pfMs">Настроить</button></div>`;
    };
    drawProfiles();
    $('#pfPanel', el).onclick = async (e) => {
      const row = e.target.closest('.row[data-id]'), a = e.target.closest('[data-a]');
      if (e.target.closest('#pfAdd')) { await openAccountPicker(); drawProfiles(); return; }
      if (e.target.closest('#pfSkin')) return openSkinPicker();
      if (e.target.closest('#pfMs')) return go('accounts');
      if (!row || !a) return; const acc = SML.acc.list.find(x => x.id === row.dataset.id); if (!acc) return;
      if (a.dataset.a === 'use') { SML.acc = await api('acc:setActive', acc.id); await saveSettings({ username: acc.name }); bus.emit('accounts'); drawProfiles(); toast('Активный профиль: ' + acc.name, 'ok'); }
      else if (await confirmDialog({ title: 'Удалить профиль?', danger: true, confirm: 'Удалить', text: `«${esc(acc.name)}» будет удалён из лаунчера${acc.type === 'microsoft' ? ' вместе с сохранённой сессией' : ''}. Сборки и миры не затрагиваются.` })) {
        SML.acc = await api('acc:remove', acc.id); bus.emit('accounts'); drawProfiles(); toast('Профиль удалён', 'ok');
      }
    };
    this.cleanups = [bus.on('accounts', drawProfiles)];
    /* --- производительность, копии, обновления --- */
    const flag = (id, key) => { $(id, el).onchange = (e) => saveSettings({ [key]: e.target.checked }).then(() => { if (key === 'animations') applyAppearance(); }); };
    flag('#dOn', 'discordRpc');
    dropdown($('#pLow', el), [{ value: 'auto', label: 'Авто' }, { value: 'on', label: 'Включён' }, { value: 'off', label: 'Выключен' }], S.lowPower || 'auto', async v => { await saveSettings({ lowPower: v }); applyAppearance(); });
    flag('#pAuto', 'autoRam'); flag('#pHide', 'hideOnLaunch'); flag('#pAnim', 'animations'); flag('#bAuto', 'autoBackup');
    const livePick = () => $('#pVideo', el).classList.toggle('hidden', (SML.S.liveWallpaper || 'off') !== 'video');
    dropdown($('#pLive', el), [{ value: 'off', label: 'Выключены' }, { value: 'aurora', label: 'Живой градиент' }, { value: 'video', label: 'Своё видео' }], S.liveWallpaper || 'off', async v => { await saveSettings({ liveWallpaper: v }); applyAppearance(); livePick(); if (v === 'video' && !SML.S.wallpaperVideo) $('#pVideo', el).click(); }); livePick();
    $('#pVideo', el).onclick = async () => { const r = await api('app:pickVideo'); if (r && r.path) { try { await saveSettings({ wallpaperVideo: r.path }); applyAppearance(); toast('Видео установлено как обои', 'ok'); } catch (e) { toast(e.message, 'err'); } } };
    dropdown($('#bKeep', el), [1, 3, 5, 10, 20].map(n => ({ value: String(n), label: String(n) })), String(S.backupKeep || 5), v => saveSettings({ backupKeep: +v }));
    $('#uCheck', el).onclick = async (e) => {
      const b = e.currentTarget, out = $('#uResult', el); b.disabled = true; b.innerHTML = '<span class="spinner"></span> Проверка…';
      try { await saveSettings({ updateRepo: $('#uRepo', el).value.trim() }); } catch (err) { b.disabled = false; b.textContent = 'Проверить'; return toast(err.message, 'err'); }
      const r = await api('upd:check'); b.disabled = false; b.textContent = 'Проверить';
      if (r.ok === false) { out.innerHTML = `<div class="row"><span class="muted">Не удалось проверить: ${esc(r.error)}</span></div>`; return; }
      out.innerHTML = r.available ? `<div class="row"><div><b>Доступна версия ${esc(r.version)}</b><span class="hint">${esc(r.notes || '')}</span></div><button class="btn primary" id="uInstall">Скачать и установить</button></div>` : `<div class="row"><span class="badge ok">Установлена последняя версия</span></div>`;
      const ui = $('#uInstall', el); if (ui) ui.onclick = () => updateFlow(ui, 'Скачать и обновить');
    };
    /* --- диагностика и очистка --- */
    const ST = { ok: ['ok', 'В порядке'], warn: ['warn', 'Внимание'], err: ['err', 'Проблема'] };
    const progressWhile = async (box, fn) => { SML.game = { state: 'preparing', instanceId: null, pct: 0, p: null }; box.innerHTML = progressHtml(); const un = bindProgress(el); try { return await fn(); } finally { un(); box.innerHTML = ''; SML.game = { state: 'idle', instanceId: null, pct: 0, p: null }; bus.emit('game'); } };
    $('#dRun', el).onclick = async (e) => {
      const b = e.currentTarget; b.disabled = true; b.innerHTML = '<span class="spinner"></span> Проверка…';
      const r = await api('diag:run'); b.disabled = false; b.textContent = 'Проверить';
      if (r.ok === false) return toast('Ошибка диагностики: ' + r.error, 'err');
      const bad = r.items.filter(i => i.status !== 'ok').length;
      $('#dRes', el).innerHTML = r.items.map(i => `<div class="row" data-id="${esc(i.id)}"><div><b>${esc(i.name)}</b><span class="hint">${esc(i.detail)}</span></div><div class="ctl"><span class="badge ${ST[i.status][0]}">${ST[i.status][1]}</span>${i.fix ? `<button class="btn sm" data-fix='${esc(JSON.stringify(i.fix))}'>${i.fix.type === 'java' ? 'Установить Java ' + i.fix.major : 'Восстановить'}</button>` : ''}</div></div>`).join('');
      toast(bad ? `Найдено проблем: ${bad}` : 'Всё в порядке', bad ? 'err' : 'ok');
    };
    $('#dRes', el).onclick = async (e) => {
      const f = e.target.closest('[data-fix]'); if (!f) return; const fix = JSON.parse(f.dataset.fix);
      if (SML.game.state !== 'idle') return toast('Дождитесь завершения текущей операции', 'err');
      f.disabled = true;
      const r = await progressWhile($('#dProg', el), () => fix.type === 'java' ? api('java:install', fix.major) : api('diag:repair', fix));
      toast(r.ok === false ? 'Ошибка: ' + r.error : fix.type === 'java' ? 'Java установлена' : 'Файлы восстановлены', r.ok === false ? 'err' : 'ok');
      if (r.ok !== false) $('#dRun', el).click();
    };
    const CL = { versions: 'Неиспользуемые версии Minecraft', libraries: 'Неиспользуемые библиотеки', assets: 'Неиспользуемые ресурсы', java: 'Ненужные среды Java', cache: 'Кэш и остатки загрузок' };
    $('#cScan', el).onclick = async (e) => {
      const b = e.currentTarget; b.disabled = true; b.innerHTML = '<span class="spinner"></span> Поиск…';
      const r = await api('clean:scan'); b.disabled = false; b.textContent = 'Найти';
      if (r.ok === false) return toast('Ошибка: ' + r.error, 'err');
      const keys = Object.keys(r.cats);
      $('#cRes', el).innerHTML = keys.length ? keys.map(k => `<div class="row"><div><b>${CL[k] || k}</b><span class="hint">${r.cats[k].count} шт · ${fmtBytes(r.cats[k].size)}</span></div><label class="switch"><input type="checkbox" data-cat="${k}" checked><i></i></label></div>`).join('') + `<div class="row"><div><b>Можно освободить ${fmtBytes(r.total)}</b></div><button class="btn primary" id="cRun">Очистить выбранное</button></div>` : '<div class="row"><span class="badge ok">Лишнего не найдено</span></div>';
    };
    $('#cRes', el).onclick = async (e) => {
      if (!e.target.closest('#cRun')) return; const cats = $$('#cRes [data-cat]', el).filter(x => x.checked).map(x => x.dataset.cat);
      if (!cats.length) return toast('Ничего не выбрано', 'err');
      if (!(await confirmDialog({ title: 'Очистить выбранное?', danger: true, confirm: 'Очистить', text: 'Будут удалены только данные, которые не нужны ни одной сборке. Если что-то понадобится позже, лаунчер скачает его заново.' }))) return;
      const r = await api('clean:run', cats);
      if (r.ok === false) return toast('Ошибка: ' + r.error, 'err'); toast(`Освобождено ${fmtBytes(r.freed)}`, 'ok'); $('#cRes', el).innerHTML = ''; this.drawDisk(el);
    };
    this.drawJava(el); this.drawDisk(el);
  },
  async drawJava(el) {
    const p = $('#jPanel', el); if (!p) return; const { installed, system } = await api('java:list'); if (SML.current !== 'settings') return;
    const row = (j, managed) => `<div class="row"><div><b>Java ${j.major || '?'} <span class="muted" style="font-weight:400">${esc(j.version || '')}</span></b><span class="hint mono">${esc(j.path)}</span></div>${managed ? `<button class="btn sm" data-rm="${esc(j.id)}">${t('Удалить')}</button>` : '<span class="badge gray">системная</span>'}</div>`;
    p.innerHTML = `<div class="row"><div><b>Установка Java</b><span class="hint">Нужная версия ставится автоматически (Eclipse Temurin, проверка SHA-256). Здесь можно поставить заранее.</span></div><div class="seg" id="jIns">${[8, 17, 21].map(v => `<button data-v="${v}">+ Java ${v}</button>`).join('')}</div></div>
      ${[...installed.filter(j => j.ok).map(j => row(j, true)), ...system.map(j => row(j, false))].join('') || '<div class="row"><span class="muted">Установленных Java нет — нужная скачается при первом запуске.</span></div>'}
      <div id="jProg"></div><div class="row"><div><b>Своя Java для всех сборок</b><span class="hint">Пусто — подбор по версии Minecraft</span></div><div class="ctl"><input class="field" id="jPath" style="width:300px" placeholder="C:\\…\\bin\\java.exe" value="${esc(SML.S.javaPath || '')}"><button class="btn" id="jCheck">Проверить</button></div></div>`;
    p.onclick = async (e) => {
      const rm = e.target.closest('[data-rm]'); if (rm) { if (SML.game.state !== 'idle') return toast('Дождитесь завершения запуска', 'err'); if (await confirmDialog({ title: 'Удалить Java?', danger: true, confirm: 'Удалить', text: 'Среда будет удалена. При необходимости лаунчер скачает её снова.' })) { await api('java:remove', rm.dataset.rm); toast('Java удалена', 'ok'); this.drawJava(el); } return; }
      const ins = e.target.closest('#jIns button'); if (ins) {
        if (SML.game.state !== 'idle') return toast('Дождитесь завершения текущей операции', 'err');
        SML.game = { state: 'preparing', instanceId: null, pct: 0, p: null }; $('#jProg', el).innerHTML = progressHtml(); const un = bindProgress(el);
        const r = await api('java:install', ins.dataset.v); un(); SML.game = { state: 'idle', instanceId: null, pct: 0, p: null }; bus.emit('game');
        toast(r.ok ? `Java ${ins.dataset.v} установлена` : 'Ошибка: ' + r.error, r.ok ? 'ok' : 'err'); this.drawJava(el);
      }
      if (e.target.closest('#jCheck')) { const v = $('#jPath', el).value.trim(); if (!v) { await saveSettings({ javaPath: null }); return toast('Автоматический выбор Java', 'ok'); } const r = await api('java:probe', v); if (!r.ok) return toast('Java не запускается: ' + (r.error || ''), 'err'); await saveSettings({ javaPath: v }); toast(`Java ${r.major} принята`, 'ok'); }
    };
  },
  async drawDisk(el) {
    const d = await api('disk:usage'); const p = $('#dPanel', el); if (!p || SML.current !== 'settings' || d.ok === false) return;
    const parts = [['instances', 'Сборки и миры', 'var(--accent)'], ['assets', 'Ресурсы', '#30D158'], ['libraries', 'Библиотеки', '#FF9F0A'], ['runtimes', 'Java', '#BF5AF2'], ['versions', 'Версии', '#64D2FF'], ['cache', 'Кэш', '#8E8E93']];
    const total = d.used || 1; // доли считаются от занятого лаунчером, иначе на большом диске полоса не видна
    p.innerHTML = `<div style="display:flex;justify-content:space-between;margin-bottom:10px"><b>Лаунчер занимает ${fmtBytes(d.used)}</b><span class="muted">${d.free != null ? 'свободно ' + fmtBytes(d.free) + ' на диске' : ''}</span></div>
      <div class="bar seg-bar">${parts.map(([k, , c]) => `<i style="width:${(d.parts[k] / total * 100).toFixed(2)}%;background:${c}"></i>`).join('')}</div>
      <div class="legend">${parts.map(([k, l, c]) => `<span><i style="background:${c}"></i>${l} · ${fmtBytes(d.parts[k])}</span>`).join('')}</div>`;
  },
  leave() { (this.cleanups || []).forEach(f => f()); this.cleanups = []; }
};
