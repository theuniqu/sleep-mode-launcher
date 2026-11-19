import io
def rw(p, pairs):
    s = io.open(p, encoding='utf-8').read()
    for a, b in pairs:
        assert a in s, (p, a[:80])
        s = s.replace(a, b, 1)
    io.open(p, 'w', encoding='utf-8').write(s)

# ---- боковая панель: без кнопки «Аккаунты»; горячие клавиши ----
rw('src/renderer/app.js', [
 ("'shots', 'news', 'accounts'", "'shots', 'news'"),
 ("/^[1-7]$/", "/^[1-6]$/"),
])
rw('src/renderer/pages/accounts.js', [("title: 'Аккаунты', icon: 'user', key: '6',", "title: 'Аккаунты', icon: 'user', hidden: true, nav: 'settings',")])
rw('src/renderer/pages/settings.js', [("key: '7'", "key: '6'")])
rw('src/renderer/ui.js', [("const pages = Object.entries(SML.pages).filter(([, p]) => p.title)", "const pages = Object.entries(SML.pages).filter(([, p]) => p.title && !p.hidden)")])

# ---- настройки: раздел «Профили» ----
s = io.open('src/renderer/pages/settings.js', encoding='utf-8').read()
marker = '<div class="section-title">Оформление</div>'
assert marker in s
s = s.replace(marker, '''<div class="section-title">Профили</div><div class="panel glass" id="pfPanel"></div>
      ''' + marker, 1)
handlers = r'''    /* --- профили: добавить, выбрать, удалить --- */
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
'''
anchor = "    /* --- производительность, копии, обновления --- */"
assert anchor in s
s = s.replace(anchor, handlers + anchor, 1)
# leave() должен снимать подписки
s = s.replace("  leave() {}\n};", "  leave() { (this.cleanups || []).forEach(f => f()); this.cleanups = []; }\n};", 1)
io.open('src/renderer/pages/settings.js', 'w', encoding='utf-8').write(s)

# ---- журнал изменений и версия ----
rw('src/renderer/changelog.js', [("const CHANGELOG = [\n", """const CHANGELOG = [
  {
    version: '1.4.0', date: '2026-11-20',
    added: [
      'Установка сборок CurseForge: «Сборки» → «Импорт» принимает .zip-сборки CurseForge (моды качаются без API-ключа; хэши файлов проверить нельзя)',
      'Полный 3D-предпросмотр скинов: рядом с выбором скин вращается целиком, виды «Спереди» и «Сзади», «Классика» и «Тонкие руки» (Alex)',
      'Проверка совместимости загрузчика при создании сборки: сразу видно, что Fabric или Forge недоступны для выбранной версии',
      'Профили в настройках: добавить, выбрать и удалить; кнопка «Аккаунты» из меню убрана',
    ],
    improved: [
      'Корректный приоритет настроек памяти: память сборки → общая настройка → автоподбор; завышенное значение ограничивается по ОЗУ и по 32-битной Java, с понятным уведомлением',
      'Свои аргументы JVM заменяют рекомендуемые, а не складываются с ними (раньше могли конфликтовать)',
      'Умнее выбор Java: точная версия и среда лаунчера в приоритете, для Forge и NeoForge подставляется только нужная Java, 32-битная не выбирается',
      'Ровный ползунок памяти с заливкой до значения',
      'Свой текст в баннере обновления без лишних символов',
    ],
    fixed: [
      'Уведомления больше не залипают и не множатся: одинаковые объединяются, держатся по длине текста, закрываются по клику или крестику, на паузе при наведении',
      'Окно «Лаунчер обновлён» больше не показывается при новой установке',
    ],
  },
""")])
rw('package.json', [('"version": "1.3.3"', '"version": "1.4.0"')])
print('ok')
