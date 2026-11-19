/* Аккаунты: офлайн и Microsoft (device code), выбор активного, предпросмотр скина. */
async function loadAccounts() { const r = await api('acc:list'); SML.acc = r.list ? r : { list: [], active: null }; bus.emit('accounts'); }
const activeAccount = () => SML.acc.list.find(a => a.id === SML.acc.active) || null;

SML.pages.accounts = {
  title: 'Аккаунты', icon: 'user', hidden: true, nav: 'settings', skin: null, offAuth: null,
  render(el) {
    el.innerHTML = `<div class="page-head"><h2 class="title">${t('Аккаунты')}</h2><div class="head-tools"><button class="btn" id="aOff">${ic('plus')} Офлайн-аккаунт</button><button class="btn primary" id="aMs">${ic('plus')} Microsoft</button></div></div>
      <div style="display:grid;grid-template-columns:1fr 280px;gap:16px;align-items:start"><div style="display:flex;flex-direction:column;gap:16px"><div id="aCode"></div><div class="list" id="aList"></div>
        <div class="panel pad glass"><b>Вход через Microsoft</b><p class="muted" style="margin:6px 0 10px;line-height:1.5">Чтобы войти лицензионным аккаунтом, нужно один раз зарегистрировать «приложение лаунчера» у Microsoft и получить одобрение Mojang. Это бесплатно, но одобрение делается вручную. Офлайн-аккаунты работают сразу, без этого.</p>
          <ol class="steps"><li><b>Создайте приложение в Azure.</b> App registrations → New registration; тип учётных записей — «Personal Microsoft accounts» (личные); затем Authentication → «Allow public client flows» = Yes. <button class="btn sm" data-url="https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade">Открыть Azure</button></li>
          <li><b>Скопируйте «Application (client) ID»</b> со страницы приложения и вставьте в поле ниже, нажмите «Проверить».</li>
          <li><b>Подайте заявку Mojang</b>, чтобы приложению разрешили Minecraft API. Одобрение обычно занимает несколько дней; до него вход вернёт отказ. <button class="btn sm" data-url="https://aka.ms/mce-reviewappid">Открыть форму заявки</button></li></ol>
          <div class="head-tools" style="justify-content:flex-start"><input class="field" id="aCid" style="width:340px" placeholder="Client ID (GUID)" value="${esc(SML.S.msClientId)}"><button class="btn" id="aCidCheck">Проверить</button><button class="btn" id="aCidSave">Сохранить</button></div></div></div>
        <div class="panel pad glass skin-wrap"><b>Скин</b><div class="skin-stage" id="skinStage"><div class="scene"><div class="model" id="skinModel"></div></div><div class="floor"></div></div>
          <button class="btn primary" id="skinPick">Выбрать скин…</button><span class="faint" style="font-size:12px;text-align:center">Пресеты, свой файл (PNG 64×64 или 64×32) или скин игрока по нику</span></div></div>`;
    const draw = () => {
      $('#aList', el).innerHTML = SML.acc.list.length ? SML.acc.list.map(a => `<div class="acc glass" data-id="${esc(a.id)}"><div class="avatar">${esc(a.name[0].toUpperCase())}</div><div class="grow"><b>${esc(a.name)}</b><div class="muted" style="font-size:12.5px">${a.type === 'microsoft' ? 'Microsoft · лицензия' : 'Офлайн-режим'}</div></div>
        ${a.id === SML.acc.active ? '<span class="badge ok">Активный</span>' : '<button class="btn sm" data-a="use">Использовать</button>'}<button class="btn sm icon" data-a="del" data-tip="${t('Удалить')}">${ic('trash')}</button></div>`).join('')
        : `<div class="empty glass">${ic('user')}<b>Аккаунтов нет</b>Добавьте офлайн-аккаунт с ником или войдите через Microsoft</div>`;
    };
    draw();
    $('#aList', el).onclick = async (e) => {
      const row = e.target.closest('.acc'), a = e.target.closest('[data-a]'); if (!row || !a) return; const acc = SML.acc.list.find(x => x.id === row.dataset.id);
      if (a.dataset.a === 'use') { SML.acc = await api('acc:setActive', acc.id); await saveSettings({ username: acc.name }); draw(); toast('Активный аккаунт: ' + acc.name, 'ok'); bus.emit('accounts'); }
      else if (await confirmDialog({ title: 'Удалить аккаунт?', danger: true, confirm: 'Удалить', text: `«${esc(acc.name)}» будет удалён из лаунчера${acc.type === 'microsoft' ? ' вместе с сохранённой сессией' : ''}.` })) { SML.acc = await api('acc:remove', acc.id); draw(); bus.emit('accounts'); }
    };
    $('#aOff', el).onclick = () => { const m = modal(`<h3>Офлайн-аккаунт</h3><label class="lbl">Никнейм</label><input class="field wide" id="oN" maxlength="16" placeholder="Steve"><p style="margin-top:10px;font-size:12.5px">3–16 символов: латиница, цифры и «_». Подходит для одиночной игры и серверов без проверки лицензии.</p><div class="sheet-actions"><button class="btn" data-x="no">${t('Отмена')}</button><button class="btn primary" data-x="yes">${t('Добавить аккаунт')}</button></div>`, { onMount: (m) => { $('#oN', m.el).focus(); m.el.addEventListener('click', async (e) => { const b = e.target.closest('[data-x]'); if (!b) return; if (b.dataset.x === 'no') return m.close(); const r = await api('acc:addOffline', $('#oN', m.el).value); if (r.ok === false) return toast(r.error, 'err'); SML.acc = r; m.close(); draw(); bus.emit('accounts'); toast('Аккаунт добавлен', 'ok'); }); } }); };
    el.addEventListener('click', (e) => { const u = e.target.closest('[data-url]'); if (u) api('app:openExternal', u.dataset.url); });
    $('#aCidCheck', el).onclick = async (e) => {
      const b = e.currentTarget; b.disabled = true; b.innerHTML = '<span class="spinner"></span>';
      const r = await api('acc:checkClient', $('#aCid', el).value); b.disabled = false; b.textContent = 'Проверить';
      if (r.ok) { await saveSettings({ msClientId: $('#aCid', el).value.trim() }); toast('Microsoft принял Client ID и он сохранён. Остался шаг 3: одобрение Mojang', 'ok', 8000); }
      else toast('Client ID не подошёл: ' + r.error, 'err', 9000);
    };
    $('#aCidSave', el).onclick = async () => { await saveSettings({ msClientId: $('#aCid', el).value.trim() }); toast('Client ID сохранён', 'ok'); };
    $('#aMs', el).onclick = async () => {
      const r = await api('acc:msLogin'); if (r.ok === false) return toast(r.error, 'err', 6000);
      $('#aCode', el).innerHTML = `<div class="code-card glass"><div class="muted">Откройте <b>${esc(r.url)}</b> (уже открыто в браузере) и введите код:</div><div class="code">${esc(r.userCode)}</div><div class="muted"><span class="spinner" style="border-color:var(--field-hi);border-top-color:var(--accent)"></span> Ожидание входа…</div><button class="btn sm" id="aCancel" style="margin-top:10px">${t('Отмена')}</button></div>`;
      $('#aCancel', el).onclick = () => { api('acc:msCancel'); $('#aCode', el).innerHTML = ''; };
    };
    this.off = sml.on('auth:done', async (r) => { if (SML.current !== 'accounts') return; $('#aCode', el).innerHTML = ''; if (r.ok) { SML.acc = r.list ? { list: r.list, active: r.active } : SML.acc; await loadAccounts(); draw(); toast('Вход выполнен', 'ok'); } else toast('Вход не удался: ' + r.error, 'err', 7000); });
    this.skin = initSkinViewer($('#skinStage', el), $('#skinModel', el), currentSkinData(), currentSkinSlim());
    $('#skinPick', el).onclick = () => openSkinPicker({ onPick: (d) => this.skin && this.skin.set(d, currentSkinSlim()) });
  },
  leave() { if (this.skin) this.skin.destroy(); this.skin = null; if (this.off) this.off(); api('acc:msCancel'); }
};
