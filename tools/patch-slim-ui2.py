import io
def rw(p, pairs):
    s = io.open(p, encoding='utf-8').read()
    for a, b in pairs:
        assert a in s, (p, a[:80])
        s = s.replace(a, b, 1)
    io.open(p, 'w', encoding='utf-8').write(s)

# ================= ui.js: выбор скина с полным 3D-предпросмотром =================
s = io.open('src/renderer/ui.js', encoding='utf-8').read()
a = s.index('/* ---- выбор скина ---- */')
b = s.index('/* ---- вход в аккаунт')
new = r'''/* ---- выбор скина: сетка слева, полный 3D-предпросмотр справа ---- */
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

'''
s = s[:a] + new + s[b:]

# проверка совместимости загрузчика в окне сборки
for old, nw in [
 ("<div class=\"sheet-actions\"><button class=\"btn\" data-x=\"no\">${t('Отмена')}</button><button class=\"btn primary\" data-x=\"yes\">${t('Сохранить')}</button></div>`, {\n    onMount: (m) => {\n      let ver",
  "<div id=\"mWarn\" style=\"font-size:12.5px;margin-top:14px;min-height:18px;line-height:1.45\"></div>\n    <div class=\"sheet-actions\"><button class=\"btn\" data-x=\"no\">${t('Отмена')}</button><button class=\"btn primary\" data-x=\"yes\" id=\"mSave\">${t('Сохранить')}</button></div>`, {\n    onMount: (m) => {\n      let blocked = false, compatToken = 0;\n      let ver"),
 ("dropdown($('#mVer', m.el), rel.map(v => ({ value: v.id, label: v.id })), ver, v => ver = v);", "dropdown($('#mVer', m.el), rel.map(v => ({ value: v.id, label: v.id })), ver, v => { ver = v; checkCompat(); });"),
 ("dropdown($('#mLoader', m.el), Object.entries(LOADER_NAMES).map(([value, label]) => ({ value, label })), loader, v => loader = v);",
  """dropdown($('#mLoader', m.el), Object.entries(LOADER_NAMES).map(([value, label]) => ({ value, label })), loader, v => { loader = v; checkCompat(); });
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
      checkCompat();"""),
 ("        if (!ver) return toast('Выберите версию Minecraft', 'err');", "        if (!ver) return toast('Выберите версию Minecraft', 'err');\n        if (blocked) return toast(`${LOADER_NAMES[loader]} недоступен для Minecraft ${ver}`, 'err');"),
]:
    assert old in s, old[:70]
    s = s.replace(old, nw, 1)
io.open('src/renderer/ui.js', 'w', encoding='utf-8').write(s)

# viewer.pose(y, p, resume)
rw('src/renderer/skin.js', [("pose(y, p) { auto = false; yaw = y; pitch = p; apply(); }", "pose(y, p, resume) { yaw = y; pitch = p; auto = !!resume; apply(); }")])

# ================= core.js: уведомление об ограничении памяти =================
rw('src/renderer/core.js', [
 ("toast(`Minecraft запущен (Java ${s.java})`, 'ok');", "toast(`Minecraft запущен (Java ${s.java}${s.ram ? ', память ' + (s.ram / 1024).toFixed(1).replace('.', ',') + ' ГБ' : ''})`, 'ok'); if (s.ramNote) toast(s.ramNote, 'info', 9000);"),
])

# ================= library.js: импорт CurseForge, предупреждение о недокачанном =================
rw('src/renderer/pages/library.js', [
 ('data-tip="Установить сборку из файла .mrpack"', 'data-tip="Установить сборку из файла: .mrpack (Modrinth) или .zip (CurseForge)"'),
 ("SML.instances = r.list; bus.emit('instances'); toast(`Сборка «${r.instance.name}» установлена`, 'ok'); go('instance', { id: r.instance.id });\n    };",
  "SML.instances = r.list; bus.emit('instances'); toast(`Сборка «${r.instance.name}» установлена`, 'ok'); if (r.failed && r.failed.length) toast(`Не удалось скачать файлов: ${r.failed.length}. Остальное установлено`, 'info', 9000); go('instance', { id: r.instance.id });\n    };"),
])

# ================= settings.js: подсказка про приоритет =================
rw('src/renderer/pages/settings.js', [
 ("<div class=\"row\"><div><b>${t('Оперативная память')}</b>", "<div class=\"row\"><div><b data-tip=\"Приоритет: память, заданная в сборке → эта настройка → автоподбор лаунчера\">${t('Оперативная память')}</b>"),
])

# ================= home.js: аккуратный текст баннера =================
rw('src/renderer/pages/home.js', [
 ("${esc((u.notes || '').split('\\n').filter(Boolean).slice(0, 2).join(' · '))}", "${esc((u.notes || '').split('\\n').map(l => l.trim()).filter(l => /^[-•*]\\s/.test(l)).map(l => l.replace(/^[-•*]\\s+/, '')).slice(0, 2).join(' · '))}"),
])

# ================= CSS =================
css = r'''
/* ---- ровный ползунок: заливка до значения, ручка по центру дорожки ---- */
input[type=range] { -webkit-appearance: none; appearance: none; background: transparent; height: 22px; cursor: pointer; }
input[type=range]::-webkit-slider-runnable-track { height: 6px; border-radius: 3px; background: linear-gradient(to right, var(--accent) var(--p, 50%), var(--field-hi) var(--p, 50%)); }
input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; width: 20px; height: 20px; margin-top: -7px; border-radius: 50%; background: #fff; border: 0; box-shadow: 0 1px 6px rgba(0, 0, 0, .45), 0 0 0 4px color-mix(in srgb, var(--accent) 0%, transparent); transition: box-shadow .2s, transform .15s var(--ease); }
input[type=range]:hover::-webkit-slider-thumb { box-shadow: 0 1px 6px rgba(0, 0, 0, .45), 0 0 0 6px color-mix(in srgb, var(--accent) 25%, transparent); }
input[type=range]:active::-webkit-slider-thumb { transform: scale(1.08); }

/* ---- уведомления ---- */
.toast { padding-right: 10px; } .toast .tmsg { flex: 1; line-height: 1.35; word-break: break-word; }
.toast .tx { width: 22px; height: 22px; border-radius: 50%; font-size: 16px; line-height: 1; color: rgba(255,255,255,.6); flex: none; } .toast .tx:hover { background: rgba(255,255,255,.14); color: #fff; }
.toast.out { opacity: 0; transform: translateY(8px) scale(.97); transition: opacity .25s, transform .25s; }
.toast.bump { animation: bump .3s var(--ease); } @keyframes bump { 40% { transform: scale(1.04); } }

/* ---- выбор скина с предпросмотром ---- */
.sheet.xl { width: 820px; }
.skin-pick { display: grid; grid-template-columns: 1fr 270px; gap: 18px; align-items: start; }
.skin-pick .skin-grid { grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); max-height: 430px; }
.skin-prev { display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 12px; border-radius: 20px; background: var(--field); }
.skin-prev .skin-stage { width: 250px; height: 290px; }
.skin-prev .seg button:disabled { opacity: .45; cursor: not-allowed; }
'''
with io.open('src/renderer/styles.css', 'a', encoding='utf-8') as f:
    f.write(css)

# ================= app.js: синхронизация ползунков после любой отрисовки =================
rw('src/renderer/app.js', [("  buildSidebar(); go('home', {}, { replace: true });", "  buildSidebar(); go('home', {}, { replace: true });\n  new MutationObserver(() => syncRanges()).observe($('#view'), { childList: true, subtree: true }); syncRanges();")])
print('part2 ok')
