/* Что нового: список изменений Sleep Mode Launcher (данные — changelog.js). */
SML.pages.news = {
  title: 'Что нового', icon: 'star', key: '5',
  async render(el) {
    const info = await api('app:info'); if (SML.current !== 'news') return;
    const block = (title, items, cls) => items && items.length ? `<div style="margin-top:14px"><span class="badge ${cls}">${title}</span><div style="margin-top:8px">${items.map(i => `<div style="display:flex;gap:10px;margin:6px 0;line-height:1.45"><span class="muted">•</span><span>${esc(i)}</span></div>`).join('')}</div></div>` : '';
    el.innerHTML = `<div class="page-head"><h2 class="title">${t('Что нового')}</h2><div class="head-tools"><span class="muted">Установлена версия ${esc(info.version)}</span><button class="btn" id="nUpd">${ic('refresh')} Проверить обновления</button></div></div>
      ${CHANGELOG.map((c, i) => `<div class="panel pad glass"><div style="display:flex;align-items:center;gap:12px"><h3 style="font-size:22px;letter-spacing:-.4px">Версия ${esc(c.version)}</h3>${c.version === info.version ? '<span class="badge ok">Установлена</span>' : ''}<span class="muted" style="margin-left:auto">${fmtDate(Date.parse(c.date)).replace(/, \d+:\d+$/, '')}</span></div>
        ${block('Добавлено', c.added, 'ok')}${block('Улучшено', c.improved, '')}${block('Исправлено', c.fixed, 'warn')}</div>`).join('')}`;
    $('#nUpd', el).onclick = () => go('settings');
  }
};
