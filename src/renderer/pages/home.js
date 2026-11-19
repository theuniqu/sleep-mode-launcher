/* Главная: выбранная сборка, запуск, статистика, избранное, недавние. */
SML.pages.home = {
  title: 'Главная', icon: 'home', key: '1', cleanups: [], skin: null,
  render(el) {
    const sel = instById(SML.S.selectedInstance), ver = sel ? sel.version : SML.S.selectedVersion;
    const quickLoader = SML.S.selectedLoader || 'vanilla';
    const tgt = { versionId: ver, loader: sel ? sel.loader : quickLoader, instanceId: sel ? sel.id : null };
    const loaderTxt = LOADER_NAMES[sel ? sel.loader : quickLoader];
    el.innerHTML = `
      <div id="hUpd"></div>
      <div class="hero glass"><div class="cover" style="background-image:${coverFull(sel)}"></div>
        <div style="max-width:60%"><div class="eyebrow" id="hEye"></div><h1>${esc(sel ? sel.name : (ver ? (quickLoader === 'vanilla' ? 'Minecraft ' : LOADER_NAMES[quickLoader] + ' ') + ver : 'Выберите версию'))}</h1>
          <div class="meta"><span class="badge">Minecraft ${esc(ver || '—')}</span><span class="badge">${loaderTxt}</span><span class="badge gray" id="hAcc"></span><span id="hStat"></span></div>
          <div class="hero-actions"><button class="play" id="hPlay"><span class="fill"></span><span class="lbl"></span></button>
            <button class="btn" id="hVer">${sel ? t('Обзор') : 'Выбрать версию'}</button><button class="btn icon" id="hNew" data-tip="${t('Новая сборка')}">${ic('plus')}</button></div></div>
        <div class="skin-wrap"><div class="skin-stage" id="skinStage"><div class="scene"><div class="model" id="skinModel"></div></div><div class="floor"></div></div><button class="btn sm" id="hSkin">Сменить скин</button></div></div>
      <div id="hProg"></div>
      <div class="stats"><div class="stat glass"><label>Сборок</label><b>${SML.instances.length}</b><small>${SML.instances.filter(i => i.favorite).length} в избранном</small></div>
        <div class="stat glass"><label>Установлено модов</label><b id="sMods">…</b><small>во всех сборках</small></div>
        <div class="stat glass"><label>Память</label><b id="sMem">…</b><small id="sMemSub"></small></div>
        <div class="stat glass"><label>Версия Minecraft</label><b>${esc(ver || '—')}</b><small>${SML.latest ? 'последняя ' + esc(SML.latest.release) : ''}</small></div></div>
      <div id="hRun"></div>
      <div class="section-title">${t('Избранные')}</div><div class="row-scroll" id="hFav"></div>
      <div class="section-title">${t('Недавние')}</div><div class="recent glass" id="hRecent"></div>`;

    const accNow = SML.acc.list.find(a => a.id === SML.acc.active); $('#hAcc', el).textContent = accNow ? accNow.name : 'Войдите в аккаунт';
    $('#hVer', el).onclick = async () => { if (sel) return go('instance', { id: sel.id }); const v = await pickVersion(SML.S.selectedVersion, SML.S.selectedLoader || 'vanilla'); if (v) { await saveSettings({ selectedVersion: v.id, selectedLoader: v.loader, selectedInstance: null }); statusCache.clear(); rerender(); } };
    $('#hNew', el).onclick = () => openCreateInstance();
    const paintUpd = () => {
      const u = SML.update, box = $('#hUpd', el); if (!box) return;
      if (!u) { box.innerHTML = ''; return; }
      box.innerHTML = `<div class="panel pad glass" style="display:flex;gap:16px;align-items:center;margin-bottom:16px;border-color:var(--accent)"><div style="font-size:26px">${ic('download')}</div><div class="grow" style="flex:1;min-width:0"><b style="font-size:16px">Доступна новая версия ${esc(u.version)}</b><div class="muted" style="font-size:12.5px;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc((u.notes || '').split('\n').map(l => l.trim()).filter(l => /^[-•*]\s/.test(l)).map(l => l.replace(/^[-•*]\s+/, '')).slice(0, 2).join(' · '))}</div></div><button class="btn primary" id="hUpdGo">Обновить до ${esc(u.version)}</button></div>`;
      const gb = $('#hUpdGo', el); gb.onclick = () => updateFlow(gb, `Обновить до ${u.version}`); if (SML.upd.state !== 'idle') { SML.upd.btn = gb; SML.upd.label = `Обновить до ${u.version}`; updPaint(); }
    };
    paintUpd();
    const stat = { value: null };
    const paintPlay = () => {
      const m = playButtonModel(tgt.instanceId, stat.value), b = $('#hPlay', el); if (!b) return;
      b.className = 'play ' + m.cls; b.disabled = !!m.off; $('.lbl', b).textContent = m.label; $('.fill', b).style.width = (m.pct || 0) + '%';
      const run = SML.game.state === 'running' && SML.game.instanceId === tgt.instanceId;
      $('#hEye', el).innerHTML = run ? '<span class="dot"></span> Игра запущена' : sel ? t('Выбранная сборка') : 'Быстрый запуск';
      $('#hProg', el).innerHTML = SML.game.state === 'preparing' ? progressHtml() : '';
      if (SML.game.state === 'preparing') { this.unprog && this.unprog(); this.unprog = bindProgress(el); }
      const s = stat.value; $('#hStat', el).innerHTML = s && s.state === 'update' ? `<span class="badge warn">Доступно обновление ${esc(s.latest || '')}</span>` : s && s.state === 'install' ? '<span class="badge gray">Требуется установка</span>' : '';
    };
    $('#hPlay', el).onclick = () => launch(tgt.instanceId);
    paintPlay(); playStatus(tgt).then(s => { stat.value = s; paintPlay(); });

    const paintLists = () => {
      const favs = SML.instances.filter(i => i.favorite);
      $('#hFav', el).innerHTML = favs.map(i => instCardHtml(i, { mini: true })).join('') + newInstTile().replace('class="inst', 'style="min-width:250px" class="inst');
      const rec = SML.instances.filter(i => i.lastPlayed).sort((a, b) => b.lastPlayed - a.lastPlayed).slice(0, 5);
      $('#hRecent', el).innerHTML = rec.length ? rec.map(i => `<div class="recent-item" data-id="${esc(i.id)}"><img src="${iconOf(i)}"><div class="grow"><b>${esc(i.name)}</b><span class="muted">${LOADER_NAMES[i.loader]} ${esc(i.version)} · ${ago(i.lastPlayed)}</span></div><span class="muted">${fmtPlay(i.playedMs)}</span><button class="play sm" data-play="${esc(i.id)}"><span>${t('Играть')}</span></button></div>`).join('')
        : `<div class="empty">${ic('play')}<b>Здесь появятся запущенные сборки</b>Запустите игру, и она окажется в этом списке</div>`;
      const run = SML.game.state === 'running' && instById(SML.game.instanceId);
      $('#hRun', el).innerHTML = run ? `<div class="section-title"><span class="dot"></span> ${t('Запущено сейчас')}</div>${instCardHtml(run, { mini: true }).replace('mini', 'mini')}` : '';
    };
    paintLists(); bindInstCards($('#hFav', el)); bindInstCards($('#hRun', el));
    $('#hRecent', el).onclick = (e) => { const p = e.target.closest('[data-play]'); if (p) return launch(p.dataset.play); const r = e.target.closest('[data-id]'); if (r) go('instance', { id: r.dataset.id }); };
    prefetchStatuses(SML.instances).then(() => SML.current === 'home' && paintLists());

    // тяжёлые данные подгружаются после показа
    api('app:info').then(info => { if (SML.current !== 'home') return; const alloc = (sel && sel.ramMb) || SML.S.ramMb; $('#sMem', el).textContent = fmtGb(alloc); $('#sMemSub', el).textContent = `выделено из ${fmtGb(Math.round(info.memTotal / 1048576))}`; });
    Promise.all(SML.instances.map(i => api('mods:list', i.id, false).then(r => (r.mods || []).filter(m => m.enabled).length).catch(() => 0))).then(n => { if (SML.current === 'home') $('#sMods', el).textContent = n.reduce((a, b) => a + b, 0); });

    this.skin = initSkinViewer($('#skinStage', el), $('#skinModel', el), currentSkinData(), currentSkinSlim());
    $('#hSkin', el).onclick = () => openSkinPicker({ onPick: (d) => this.skin && this.skin.set(d, currentSkinSlim()) });
    this.cleanups = [bus.on('update', paintUpd), bus.on('game', () => { paintPlay(); paintLists(); }), bus.on('progress', () => { const b = $('#hPlay', el); if (b && SML.game.state === 'preparing' && SML.game.instanceId === tgt.instanceId) { $('.lbl', b).textContent = `Подготовка — ${SML.game.pct}%`; $('.fill', b).style.width = SML.game.pct + '%'; } }), bus.on('instances', () => SML.current === 'home' && rerender()), bus.on('settings', () => SML.current === 'home' && rerender())];
  },
  leave() { this.cleanups.forEach(f => f()); this.cleanups = []; if (this.unprog) this.unprog(); this.unprog = null; if (this.skin) this.skin.destroy(); this.skin = null; }
};
