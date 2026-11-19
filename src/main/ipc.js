// Все IPC-обработчики. Рендерер не получает доступа к Node — только к этим методам через preload.
const { ipcMain, shell, nativeTheme, nativeImage, app, dialog } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./store');
const discord = require('./discord');
const core = {
  versions: require('./core/versions'), java: require('./core/java'), game: require('./core/game'), loaders: require('./core/loaders'),
  mods: require('./core/mods'), mr: require('./core/modrinth'), backups: require('./core/backups'), crash: require('./core/crash'), diag: require('./core/diag'), graphics: require('./core/graphics'), clean: require('./core/clean'), mrpack: require('./core/mrpack'), cfpack: require('./core/cfpack'), packExport: require('./core/mrpack-export'), updater: require('./core/updater'), ms: require('./core/msauth'), net: require('./core/net')
};

// Application ID приложения «Sleep Mode Launcher» в Discord (публичный идентификатор, не секрет): статус показывается у каждого игрока.
const DISCORD_APP_ID = '1573020277565292635';
const WALLPAPERS = ['night', 'dawn', 'nether', 'end', 'deep', 'taiga'];
const ID_RE =/^[\w-]{1,64}$/;
const okId = (id) => { if (!ID_RE.test(String(id))) throw new Error('Недопустимый идентификатор'); return String(id); };
const root = () => store.gameRoot();

function register({ getWindow, isQuitting, hideWindow, showWindow, quit }) {
  const send = (ch, payload) => { const w = getWindow(); if (w && !w.isDestroyed() && w.webContents.getURL().startsWith('file:')) w.webContents.send(ch, payload); };
  const handle = (ch, fn) => ipcMain.handle(ch, async (e, ...a) => { try { return await fn(...a); } catch (err) { return { ok: false, error: err.message }; } });
  const wrap = (fn) => async (...a) => ({ ok: true, ...(await fn(...a)) });

  /* ---------- настройки ---------- */
  const publicSettings = () => store.getSettings();
  handle('settings:get', () => publicSettings());
  handle('settings:set', (patch) => {
    const p = { ...patch };
    if ('updateRepo' in p) { const r = String(p.updateRepo || '').trim(); if (r && !/^[\w.-]+\/[\w.-]+$/.test(r)) throw new Error('Репозиторий в формате владелец/имя'); p.updateRepo = r; }
    if ('liveWallpaper' in p && !['off', 'aurora', 'video'].includes(p.liveWallpaper)) p.liveWallpaper = 'off';
    if ('discordAppId' in p) { const d = String(p.discordAppId || '').trim(); if (d && !/^\d{17,20}$/.test(d)) throw new Error('Application ID в Discord — число из 17–20 цифр'); p.discordAppId = d; }
    if ('backupKeep' in p) p.backupKeep = Math.min(30, Math.max(1, parseInt(p.backupKeep, 10) || 5));
    if ('wallpaperVideo' in p && p.wallpaperVideo && !/\.(mp4|webm)$/i.test(p.wallpaperVideo)) throw new Error('Нужен файл mp4 или webm');
    store.patchSettings(p);
    if ('discordAppId' in p || 'discordRpc' in p) setImmediate(() => applyPresence());
    if (patch.theme) {
      nativeTheme.themeSource = patch.theme === 'auto' ? 'system' : patch.theme;
      const w = getWindow(); const dark = patch.theme === 'dark' || (patch.theme === 'auto' && nativeTheme.shouldUseDarkColors);
      if (w) w.setTitleBarOverlay({ color: '#00000000', symbolColor: dark ? '#ffffff' : '#1d1d1f', height: 44 });
    }
    return publicSettings();
  });

  /* ---------- версии, загрузчики, Java ---------- */
  handle('versions:list', (force) => core.versions.list(root(), { force: !!force }).catch(e => ({ ok: false, versions: [], error: e.message })));
  handle('loader:versions', wrap(async (l, mc) => ({ list: await core.loaders.versionsFor(l, mc) })));
  handle('loader:minecraft', wrap(async (l) => ({ list: await core.loaders.minecraftVersionsFor(l) })));
  handle('java:list', async () => ({ installed: await core.java.listInstalled(root()), system: await core.java.listSystem() }));
  handle('java:probe', (p) => core.java.probe(String(p)));
  handle('java:remove', (id) => core.java.remove(root(), String(id)));
  handle('java:recommend', async (versionId, loader) => { const vj = await core.versions.resolve(root(), versionId); return { ok: true, ...core.java.recommend(vj, loader) }; });
  handle('game:status', async (o) => ({ ok: true, ...(await core.game.status(root(), o)) }));

  /* ---------- сборки ---------- */
  const LOADERS = ['vanilla', 'fabric', 'forge', 'neoforge', 'quilt'];
  const clean = (d) => ({
    name: String(d.name || 'Новая сборка').trim().slice(0, 40) || 'Новая сборка',
    icon: String(d.icon || 'cube').replace(/[^a-z]/g, ''),
    version: String(d.version || '').slice(0, 40),
    loader: LOADERS.includes(d.loader) ? d.loader : 'vanilla',
    loaderVersion: d.loaderVersion ? String(d.loaderVersion).slice(0, 40) : null,
    ramMb: d.ramMb ? Math.min(65536, Math.max(512, +d.ramMb | 0)) : null,
    javaPath: d.javaPath ? String(d.javaPath).slice(0, 400) : null,
    jvmArgs: String(d.jvmArgs || '').slice(0, 1000),
    favorite: !!d.favorite,
    gfx: ['low', 'medium', 'max'].includes(d.gfx) ? d.gfx : null,
    cover: WALLPAPERS.includes(d.cover) ? d.cover : null,
    notes: String(d.notes || '').slice(0, 300)
  });
  const instList = () => store.instances.read();
  handle('inst:list', () => instList());
  handle('inst:save', (d) => {
    const l = instList().slice();
    if (d.id) { const i = l.findIndex(x => x.id === d.id); if (i < 0) throw new Error('Сборка не найдена'); l[i] = { ...l[i], ...clean({ ...l[i], ...d }) }; }
    else l.push({ id: crypto.randomUUID(), created: Date.now(), playedMs: 0, lastPlayed: null, ...clean(d) });
    return store.instances.write(l);
  });
  handle('inst:touch', (id, patch) => store.instances.write(instList().map(x => x.id === id ? { ...x, ...patch } : x)));
  handle('inst:duplicate', (id) => {
    const l = instList().slice(); const s = l.find(x => x.id === id); if (!s) return l;
    const nid = crypto.randomUUID(); l.push({ ...s, id: nid, name: (s.name + ' копия').slice(0, 40), created: Date.now(), lastPlayed: null, playedMs: 0, favorite: false });
    const src = path.join(root(), 'instances', id), dst = path.join(root(), 'instances', nid);
    if (fs.existsSync(src)) fs.cpSync(src, dst, { recursive: true, filter: (p) => !/[\\/](logs|crash-reports|screenshots)([\\/]|$)/.test(p) });
    return store.instances.write(l);
  });
  handle('inst:delete', (id, withFiles) => {
    okId(id);
    if (withFiles) fs.rmSync(path.join(root(), 'instances', id), { recursive: true, force: true });
    return store.instances.write(instList().filter(x => x.id !== id));
  });
  handle('inst:icons', () => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'assets', 'icons', 'instances', 'index.json'), 'utf8')); } catch { return ['cube']; } });
  handle('inst:openFolder', (id) => { const d = path.join(root(), 'instances', okId(id || 'default')); fs.mkdirSync(d, { recursive: true }); return shell.openPath(d); });

  /* ---------- запуск ---------- */
  let job = null, tail = [], lastExit = null;
  const pushTail = (line) => { tail.push(line); if (tail.length > 60) tail.shift(); trackWhere(line); };

  /* ---------- Discord Rich Presence: где игрок сейчас ---------- */
  const appStart = Date.now(); let gameStart = 0, where = null; // where: { kind: 'world' | 'server', name }
  function trackWhere(line) {
    const s = String(line); let m;
    if ((m = s.match(/Preparing level "(.+?)"/))) where = { kind: 'world', name: m[1] };
    else if ((m = s.match(/Connecting to ([^\s,]+),\s*(\d+)/))) where = { kind: 'server', name: m[1] };
    else if (/Stopping server|Disconnecting from|Saving worlds/.test(s) && where) where = null;
    else return;
    applyPresence();
  }
  function activityFor() {
    if (!job) return { details: 'В лаунчере', state: 'В главном меню', timestamps: { start: appStart } };
    const inst = job.instanceId ? instList().find(x => x.id === job.instanceId) : null;
    const label = inst ? `${inst.name} · ${inst.loader && inst.loader !== 'vanilla' ? inst.loader[0].toUpperCase() + inst.loader.slice(1) + ' ' : ''}${inst.mc || ''}`.trim() : 'Minecraft';
    if (!job.running) return { details: 'Подготовка игры', state: label, timestamps: { start: Date.now() } };
    const st = !where ? 'В главном меню игры' : where.kind === 'server' ? `На сервере ${where.name}` : `В мире «${where.name}»`;
    return { details: `Играет: ${label}`, state: st, timestamps: { start: gameStart || Date.now() } };
  }
  function applyPresence() {
    try { const s = store.getSettings(), id = s.discordAppId || DISCORD_APP_ID; if (!s.discordRpc || !id) return discord.stop(); discord.start(id); discord.setActivity(activityFor()); } catch {}
  }
  setTimeout(applyPresence, 1500);
  handle('mc:cancel', () => { if (job && !job.running) { job.ac.abort(); return true; } return false; });
  handle('mc:stop', () => { if (job && job.proc) { job.proc.kill(); return true; } return false; });
  handle('mc:state', () => { const le = lastExit; lastExit = null; return { busy: !!job, running: !!(job && job.running), instanceId: job && job.instanceId, lastExit: le }; });

  const msCache = new Map(); // accountId -> { accessToken, expiresAt, uuid, name }
  async function resolveAuth(acc) {
    if (!acc || acc.type !== 'microsoft') return null;
    const c = msCache.get(acc.id);
    if (c && c.expiresAt > Date.now()) return c;
    const s = store.getSettings(); if (!s.msClientId) throw new Error('Не указан Client ID для входа через Microsoft');
    const rt = store.unseal(acc.refresh); if (!rt) throw new Error('Сессия истекла, войдите в аккаунт заново');
    const t = await core.ms.refresh(s.msClientId, rt);
    const mc = await core.ms.minecraftLogin(t.access_token);
    if (t.refresh_token) store.accounts.write(store.accounts.read().map(a => a.id === acc.id ? { ...a, refresh: store.seal(t.refresh_token) } : a));
    msCache.set(acc.id, mc); return mc;
  }

  handle('mc:play', async (o) => {
    if (job) return { ok: false, error: 'Уже идёт подготовка или игра запущена' };
    const s = store.getSettings();
    const inst = o.instanceId ? instList().find(x => x.id === o.instanceId) : null;
    const ac = new AbortController(); job = { ac, running: false, instanceId: o.instanceId || null };
    send('mc:status', { state: 'preparing', instanceId: job.instanceId }); where = null; applyPresence();
    const started = Date.now(); tail = [];
    try {
      const acc = store.accounts.read().find(a => a.id === s.activeAccount) || null;
      const auth = await resolveAuth(acc);
      const extra = (inst && inst.jvmArgs || s.jvmArgs || '').split(/\s+/).filter(Boolean);
      let modCount = 0; try { modCount = fs.readdirSync(path.join(root(), 'instances', o.instanceId || 'default', 'mods')).filter(f => /\.jar$/i.test(f)).length; } catch {}
      const r = await core.game.play(root(), {
        versionId: o.versionId, loader: o.loader || 'vanilla', loaderVersion: o.loaderVersion || (inst && inst.loaderVersion) || undefined, instanceId: o.instanceId,
        username: (auth && auth.name) || (acc && acc.name) || s.username, auth,
        modCount, ramMb: o.ramMb || (inst && inst.ramMb) || (s.autoRam ? undefined : s.ramMb), javaPath: (inst && inst.javaPath) || s.javaPath || null, extraJvm: extra, repair: !!o.repair
      }, {
        signal: ac.signal, emit: p => send('mc:progress', p), log: pushTail,
        exit: (code, err) => {
          const wasInst = job && job.instanceId; job = null; where = null; applyPresence();
          if (wasInst) store.instances.write(instList().map(x => x.id === wasInst ? { ...x, playedMs: (x.playedMs || 0) + (Date.now() - started) } : x));
          const crashed = code !== 0 && code !== null; // null — остановлено пользователем
          if (crashed) { try { fs.writeFileSync(path.join(app.getPath('userData'), 'last-crash.txt'), tail.join('\n')); } catch {} }
          let analysis = null;
          if (crashed) {
            try { const gd = path.join(root(), 'instances', wasInst || 'default'); let files = []; try { files = fs.readdirSync(path.join(gd, 'mods')); } catch {} analysis = core.crash.analyze(core.crash.collect(gd, started) + '\n' + tail.join('\n'), { code, modFiles: files }); } catch {}
          }
          const info = crashed ? { code, tail: tail.slice(-25), analysis, instanceId: wasInst || null } : null;
          lastExit = info; // окно могло быть скрыто: покажем при открытии
          send('mc:status', { state: 'exited', code, error: err, tail: info && info.tail, analysis, instanceId: wasInst || null });
          if (store.getSettings().hideOnLaunch) showWindow();
          if (wasInst && store.getSettings().autoBackup) core.backups.autoBackup(root(), wasInst, store.getSettings().backupKeep).then(m => { if (m.length) send('worlds:backup', { instanceId: wasInst, made: m }); }).catch(() => {});
        }
      });
      job.proc = r.proc; job.running = true; gameStart = Date.now(); where = null; applyPresence();
      if (job.instanceId) store.instances.write(instList().map(x => x.id === job.instanceId ? { ...x, lastPlayed: Date.now() } : x));
      send('mc:status', { state: 'running', java: r.java.major, versionId: r.versionId, instanceId: job.instanceId, ram: r.ram && r.ram.mb, ramNote: r.ram && r.ram.note });
      if (s.hideOnLaunch) setTimeout(() => { if (job && job.running) hideWindow(); }, 3500); // даём увидеть, что игра запущена
      return { ok: true, java: r.java.major };
    } catch (e) {
      job = null;
      const msg = ac.signal.aborted ? 'Отменено' : e.message;
      send('mc:status', { state: 'error', error: msg });
      return { ok: false, error: msg, cancelled: ac.signal.aborted };
    }
  });
  handle('java:install', async (major) => {
    if (job) return { ok: false, error: 'Дождитесь завершения текущей операции' };
    const ac = new AbortController(); job = { ac, running: false };
    try { return { ok: true, java: await core.java.install(root(), +major, new core.net.Tracker(p => send('mc:progress', p)), ac.signal) }; }
    catch (e) { return { ok: false, error: ac.signal.aborted ? 'Отменено' : e.message }; }
    finally { job = null; }
  });

  /* ---------- моды ---------- */
  const instOf = (id) => { const i = instList().find(x => x.id === id); if (!i) throw new Error('Сборка не найдена'); return i; };
  handle('mods:search', wrap(async (q) => core.mr.mrSearch({ ...q, type: ['modpack', 'shader', 'resourcepack'].includes(q.type) ? q.type : 'mod' })));
  handle('mods:list', wrap(async (id, identify = true) => ({ mods: await core.mods.list(root(), okId(id), { identify }) })));
  handle('mods:toggle', wrap(async (id, file) => ({ file: core.mods.toggle(root(), okId(id), file) })));
  handle('mods:remove', wrap(async (id, file) => ({ done: core.mods.remove(root(), okId(id), file) })));
  handle('mods:install', wrap(async (id, source, projectId) => {
    const inst = instOf(okId(id));
    const have = new Set((await core.mods.list(root(), id, { identify: false })).map(m => m.file));
    const opts = { loader: inst.loader, mc: inst.version };
    if (inst.loader === 'vanilla') throw new Error('Для модов нужен загрузчик: выберите Fabric, Quilt, Forge или NeoForge в настройках сборки');
    const plan = await core.mr.mrPlan(projectId, opts);
    const fresh = plan.filter(p => !have.has(p.file));
    const files = await core.mods.installPlan(root(), id, fresh, { onProgress: p => send('mods:progress', { instanceId: id, ...p }) });
    return { files, skipped: plan.length - fresh.length, plan: plan.map(p => ({ file: p.file, dependency: p.dependency })) };
  }));
  handle('mods:updates', wrap(async (id) => { const i = instOf(okId(id)); return { updates: await core.mods.checkUpdates(root(), id, { loader: i.loader, mc: i.version }) }; }));
  handle('mods:update', wrap(async (id, file, upd) => ({ file: await core.mods.applyUpdate(root(), okId(id), file, upd) })));

  /* ---------- скриншоты ---------- */
  const shotsDir = (id) => path.join(root(), 'instances', okId(id), 'screenshots');
  const shotPath = (id, file) => { if (!/^[^\\/:*?"<>|]+\.(png|jpg|jpeg)$/i.test(file)) throw new Error('Недопустимое имя'); return path.join(shotsDir(id), file); };
  handle('shots:list', wrap(async () => {
    const out = [];
    const base = path.join(root(), 'instances');
    if (fs.existsSync(base)) for (const id of fs.readdirSync(base)) {
      const d = path.join(base, id, 'screenshots'); if (!fs.existsSync(d)) continue;
      for (const f of fs.readdirSync(d)) if (/\.(png|jpe?g)$/i.test(f)) { const st = fs.statSync(path.join(d, f)); out.push({ instanceId: id, file: f, time: st.mtimeMs, size: st.size }); }
    }
    return { shots: out.sort((a, b) => b.time - a.time) };
  }));
  const thumbs = new Map();
  handle('shots:thumb', (id, file) => {
    const k = id + '/' + file; if (thumbs.has(k)) return thumbs.get(k);
    const img = nativeImage.createFromPath(shotPath(id, file)); if (img.isEmpty()) return null;
    const url = img.resize({ width: 420, quality: 'good' }).toDataURL();
    thumbs.set(k, url); if (thumbs.size > 300) thumbs.delete(thumbs.keys().next().value); return url;
  });
  handle('shots:full', (id, file) => { const b = fs.readFileSync(shotPath(id, file)); return `data:image/${/png$/i.test(file) ? 'png' : 'jpeg'};base64,${b.toString('base64')}`; });
  handle('shots:delete', wrap(async (id, file) => { fs.rmSync(shotPath(id, file), { force: true }); thumbs.delete(id + '/' + file); return {}; }));
  handle('shots:reveal', (id, file) => { shell.showItemInFolder(shotPath(id, file)); return true; });

  /* ---------- шейдеры, ресурс-паки, профили графики ---------- */
  handle('res:install', wrap(async (id, kind, projectId) => {
    const inst = instOf(okId(id)); if (!['shader', 'resourcepack'].includes(kind)) throw new Error('Неизвестный тип');
    const plan = await core.mr.mrPlanFile(String(projectId), { mc: inst.version });
    const files = await core.mods.installPlan(root(), id, plan, { sub: kind === 'shader' ? 'shaderpacks' : 'resourcepacks', ext: /\.zip$/i, onProgress: p => send('mods:progress', { instanceId: id, ...p }) });
    return { files };
  }));
  handle('res:list', wrap(async (id) => ({ resourcepack: core.mods.listRes(root(), okId(id), 'resourcepack'), shader: core.mods.listRes(root(), id, 'shader') })));
  handle('res:remove', wrap(async (id, kind, file) => ({ done: core.mods.removeRes(root(), okId(id), kind, String(file)) })));
  handle('gfx:recommend', () => ({ ok: true, ...core.graphics.recommend() }));
  handle('gfx:apply', wrap(async (id, profile) => {
    okId(id); if (job && job.instanceId === id && job.running) throw new Error('Закройте игру: она перезапишет настройки при выходе');
    const n = core.graphics.apply(root(), id, profile);
    store.instances.write(instList().map(x => x.id === id ? { ...x, gfx: profile } : x));
    return { params: n, instances: instList() };
  }));

  /* ---------- миры и резервные копии ---------- */
  handle('worlds:list', wrap(async (id) => ({ worlds: core.backups.worlds(root(), okId(id)), backups: core.backups.backups(root(), id) })));
  handle('worlds:backup', wrap(async (id, world) => ({ file: await core.backups.create(root(), okId(id), world, { keep: store.getSettings().backupKeep }) })));
  handle('worlds:restore', wrap(async (id, file) => {
    if (job && job.instanceId === id) throw new Error('Закройте игру перед восстановлением мира');
    return { world: await core.backups.restore(root(), okId(id), file) };
  }));
  handle('worlds:deleteBackup', wrap(async (id, file) => ({ done: core.backups.removeBackup(root(), okId(id), file) })));

  /* ---------- сборки Modrinth (.mrpack) ---------- */
  let packBusy = false;
  handle('packs:install', async (projectId, title) => {
    if (packBusy) return { ok: false, error: 'Уже идёт установка сборки' };
    packBusy = true; const id = crypto.randomUUID(), dir = path.join(root(), 'instances', id);
    try {
      const pack = await core.mrpack.fetchPack(root(), String(projectId));
      const info = core.mrpack.readIndex(pack.file);
      await core.mrpack.applyPack(info, dir, { onProgress: p => send('mods:progress', { instanceId: id, ...p }) });
      const inst = { id, created: Date.now(), playedMs: 0, lastPlayed: null, ...clean({ name: info.index.name || title, icon: 'cube', version: info.mc, loader: info.loader, loaderVersion: info.loaderVersion, cover: WALLPAPERS[Math.floor(Math.random() * WALLPAPERS.length)], notes: 'Сборка Modrinth' + (info.index.versionId ? ' · ' + info.index.versionId : '') }) };
      return { ok: true, instance: inst, list: store.instances.write([...instList(), inst]) };
    } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); return { ok: false, error: e.message }; }
    finally { packBusy = false; }
  });

  // Общая часть: из .mrpack-файла создать сборку (скачиваемые файлы + overrides).
  async function installPackFile(file, title) {
    const id = crypto.randomUUID(), dir = path.join(root(), 'instances', id);
    try {
      const info = core.mrpack.readIndex(file);
      await core.mrpack.applyPack(info, dir, { onProgress: p => send('mods:progress', { instanceId: id, ...p }) });
      const inst = { id, created: Date.now(), playedMs: 0, lastPlayed: null, ...clean({ name: info.index.name || title, icon: 'cube', version: info.mc, loader: info.loader, loaderVersion: info.loaderVersion, cover: WALLPAPERS[Math.floor(Math.random() * WALLPAPERS.length)], notes: 'Сборка' + (info.index.versionId ? ' · ' + info.index.versionId : '') }) };
      return { ok: true, instance: inst, list: store.instances.write([...instList(), inst]) };
    } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); return { ok: false, error: e.message }; }
  }
  // CurseForge (.zip с manifest.json) или Modrinth (.mrpack)
  async function installAnyPack(file) {
    if (!/\.mrpack$/i.test(file) && core.cfpack.isCurseForgePack(file)) {
      const id = crypto.randomUUID(), dir = path.join(root(), 'instances', id);
      try {
        const info = core.cfpack.readManifest(file);
        const res = await core.cfpack.applyPack(info, dir, { onProgress: p => send('mods:progress', { instanceId: id, ...p }) });
        const inst = { id, created: Date.now(), playedMs: 0, lastPlayed: null, ...clean({ name: info.name, icon: 'cube', version: info.mc, loader: info.loader, loaderVersion: info.loaderVersion, cover: WALLPAPERS[Math.floor(Math.random() * WALLPAPERS.length)], notes: 'Сборка CurseForge' + (info.version ? ' · ' + info.version : '') }) };
        return { ok: true, instance: inst, list: store.instances.write([...instList(), inst]), failed: res.failed, source: 'curseforge' };
      } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); return { ok: false, error: e.message }; }
    }
    return installPackFile(file, path.basename(file, path.extname(file)));
  }
  handle('packs:import', async () => {
    if (packBusy) return { ok: false, error: 'Уже идёт установка сборки' };
    const r = await dialog.showOpenDialog(getWindow(), { properties: ['openFile'], title: 'Импорт сборки', filters: [{ name: 'Сборки Modrinth и CurseForge', extensions: ['mrpack', 'zip'] }] });
    if (r.canceled) return { ok: false, cancelled: true };
    const file = r.filePaths[0];
    packBusy = true; try { return await installAnyPack(file); } finally { packBusy = false; }
  });
  handle('packs:export', async (id, opts) => {
    const inst = instOf(okId(id)); const o = opts || {};
    const base = String(o.name || inst.name).replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'modpack';
    const r = await dialog.showSaveDialog(getWindow(), { title: 'Экспорт сборки', defaultPath: base + '.mrpack', filters: [{ name: 'Сборка Modrinth', extensions: ['mrpack'] }] });
    if (r.canceled || !r.filePath) return { ok: false, cancelled: true };
    const res = await core.packExport.exportPack(root(), inst, { name: o.name, version: o.version, summary: o.summary, includeConfig: !!o.includeConfig, includeResources: !!o.includeResources }, r.filePath);
    shell.showItemInFolder(r.filePath); return { ok: true, path: r.filePath, ...res };
  });
  handle('acc:checkClient', async (clientId) => {
    const id = String(clientId || '').trim(); if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, error: 'Client ID выглядит как GUID: 8-4-4-4-12 символов (например, 1a2b3c4d-…)' };
    try { await core.ms.startDeviceCode(id); return { ok: true }; } catch (e) { return { ok: false, error: e.message }; }
  });

  /* ---------- обновления лаунчера ---------- */
  handle('upd:check', async () => {
    const repo = store.getSettings().updateRepo; store.patchSettings({ lastUpdateCheck: Date.now() });
    return core.updater.check(repo, process.env.SML_FAKE_VERSION || app.getVersion());
  });
  // Обновление в два шага: фоновая загрузка (с прогрессом), затем по кнопке — тихая установка и перезапуск на новой версии.
  let pendingUpd = null;
  handle('upd:download', async () => {
    const c = await core.updater.check(store.getSettings().updateRepo, process.env.SML_FAKE_VERSION || app.getVersion());
    if (!c.available) return { ok: false, error: 'Установлена последняя версия' };
    if (pendingUpd && pendingUpd.version === c.version && fs.existsSync(pendingUpd.file)) return { ok: true, version: c.version, ready: true };
    let got = 0; const total = (c.asset && c.asset.size) || 0, t0 = Date.now(); let last = 0;
    const file = await core.updater.download(path.join(app.getPath('userData'), 'updates'), c.asset, { onBytes: n => { got += n; const now = Date.now(); if (now - last > 150) { last = now; send('upd:progress', { got, total, pct: total ? Math.min(99, Math.round(got / total * 100)) : 0 }); } } });
    pendingUpd = { file, version: c.version, kind: c.asset.kind, sha256: c.asset.sha256 }; send('upd:progress', { got: total, total, pct: 100 });
    return { ok: true, version: c.version, ready: true };
  });
  handle('upd:apply', async () => {
    if (!pendingUpd || !fs.existsSync(pendingUpd.file)) return { ok: false, error: 'Обновление ещё не загружено' };
    // перед запуском ещё раз проверяем целостность файла
    try { if (pendingUpd.sha256 && (await core.net.hashFile(pendingUpd.file, 'sha256')) !== pendingUpd.sha256.toLowerCase()) { try { fs.unlinkSync(pendingUpd.file); } catch {} pendingUpd = null; return { ok: false, error: 'Файл обновления повреждён, нажмите «Обновить» ещё раз' }; } } catch (e) { return { ok: false, error: e.message }; }
    const cp = require('child_process'), exe = process.execPath;
    if (pendingUpd.kind === 'asar' && app.isPackaged) {
      // Быстрое обновление: после выхода подменяем resources\app.asar и сразу открываем лаунчер (занимает около секунды).
      const cur = path.join(path.dirname(exe), 'resources', 'app.asar'), nf = pendingUpd.file, sc = path.join(app.getPath('userData'), 'updates', 'apply.cmd');
      const script = ['@echo off', 'set N=0', ':wait',
        `move /y "${cur}" "${cur}.old" >nul 2>&1`, 'if errorlevel 1 (', '  set /a N+=1', '  if %N% lss 80 (', '    ping 192.0.2.1 -n 1 -w 120 >nul', '    goto wait', '  )', '  goto fail', ')',
        `copy /y "${nf}" "${cur}" >nul`, `if errorlevel 1 (move /y "${cur}.old" "${cur}" >nul & goto fail)`, `del "${cur}.old" >nul 2>&1`,
        ':fail', `start "" "${exe}"`, 'exit /b 0', ''].join('\r\n');
      fs.mkdirSync(path.dirname(sc), { recursive: true }); fs.writeFileSync(sc, script);
      cp.spawn('cmd.exe', ['/c', sc], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      quit(); return { ok: true, version: pendingUpd.version };
    }
    // Полный установщик: /S — без окон, --updated — ставится поверх, --force-run — запустить после установки
    cp.spawn(pendingUpd.file, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    quit(); return { ok: true, version: pendingUpd.version };
  });
  handle('app:pickVideo', async () => { const r = await dialog.showOpenDialog(getWindow(), { properties: ['openFile'], title: 'Видео для обоев', filters: [{ name: 'Видео', extensions: ['mp4', 'webm'] }] }); return { path: r.canceled ? null : r.filePaths[0] }; });

  /* ---------- аккаунты ---------- */
  const pubAcc = () => ({ active: store.getSettings().activeAccount, list: store.accounts.read().map(({ refresh, ...a }) => a) });
  handle('acc:list', () => pubAcc());
  handle('acc:addOffline', (name) => {
    const n = String(name || '').replace(/[^\w]/g, '').slice(0, 16); if (n.length < 3) throw new Error('Ник: от 3 до 16 символов (латиница, цифры, _)');
    const a = { id: crypto.randomUUID(), type: 'offline', name: n }; store.accounts.write([...store.accounts.read(), a]);
    if (!store.getSettings().activeAccount) store.patchSettings({ activeAccount: a.id });
    return pubAcc();
  });
  handle('acc:remove', (id) => {
    store.accounts.write(store.accounts.read().filter(a => a.id !== id)); msCache.delete(id);
    if (store.getSettings().activeAccount === id) store.patchSettings({ activeAccount: (store.accounts.read()[0] || {}).id || null });
    return pubAcc();
  });
  handle('acc:setActive', (id) => { store.patchSettings({ activeAccount: id }); return pubAcc(); });
  let msAbort = null;
  handle('acc:msLogin', async () => {
    const s = store.getSettings(); if (!s.msClientId) return { ok: false, error: 'Сначала укажите Client ID приложения Azure (Настройки → Аккаунты)' };
    const dc = await core.ms.startDeviceCode(s.msClientId);
    shell.openExternal(dc.url); msAbort = new AbortController();
    (async () => {
      try {
        const t = await core.ms.pollDeviceCode(s.msClientId, dc, msAbort.signal);
        const mc = await core.ms.minecraftLogin(t.access_token);
        const a = { id: crypto.randomUUID(), type: 'microsoft', name: mc.name, uuid: mc.uuid, skin: mc.skin, refresh: store.seal(t.refresh_token) };
        store.accounts.write([...store.accounts.read().filter(x => x.uuid !== mc.uuid), a]); msCache.set(a.id, mc);
        store.patchSettings({ activeAccount: a.id }); send('auth:done', { ok: true, ...pubAcc() });
      } catch (e) { send('auth:done', { ok: false, error: msAbort.signal.aborted ? 'Отменено' : e.message }); }
    })();
    return { ok: true, userCode: dc.userCode, url: dc.url };
  });
  handle('acc:msCancel', () => { if (msAbort) msAbort.abort(); return true; });

  /* ---------- скины ---------- */
  const pngSize = (dataUrl) => {
    const m = String(dataUrl).match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/); if (!m || m[1].length > 400000) throw new Error('Нужен PNG-файл скина (до 300 КБ)');
    const b = Buffer.from(m[1], 'base64'); if (b.length < 24 || b.readUInt32BE(0) !== 0x89504e47) throw new Error('Это не PNG');
    return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), bytes: b };
  };
  handle('skins:list', () => store.skins.read());
  handle('skins:add', (name, data, slim) => {
    const { w, h } = pngSize(data); if (w !== 64 || (h !== 64 && h !== 32)) throw new Error('Скин должен быть 64×64 или 64×32 пикселя');
    const rec = { id: crypto.randomUUID(), name: String(name || 'Скин').replace(/\.png$/i, '').trim().slice(0, 24) || 'Скин', data, slim: !!slim };
    const list = [...store.skins.read(), rec].slice(-60); store.skins.write(list); return { ok: true, skin: rec, list };
  });
  handle('skins:model', (id, slim) => store.skins.write(store.skins.read().map(s => s.id === id ? { ...s, slim: !!slim } : s)));
  handle('skins:rename', (id, name) => store.skins.write(store.skins.read().map(s => s.id === id ? { ...s, name: String(name).trim().slice(0, 24) || s.name } : s)));
  handle('skins:delete', (id) => {
    store.accounts.write(store.accounts.read().map(a => a.skinId === id ? { ...a, skinId: null } : a));
    if (store.getSettings().skinId === id) store.patchSettings({ skinId: null });
    return store.skins.write(store.skins.read().filter(s => s.id !== id));
  });
  // Официальный скин лицензионного игрока по нику (Mojang → textures.minecraft.net).
  handle('skins:fetch', async (nick) => {
    nick = String(nick || '').trim(); if (!/^\w{3,16}$/.test(nick)) throw new Error('Ник: 3–16 символов, латиница, цифры, _');
    const get = async (u) => { const r = await fetch(u, { headers: { 'User-Agent': 'SleepModeLauncher/1.0' } }); if (r.status === 404 || r.status === 204) return null; if (!r.ok) throw new Error('Mojang вернул ' + r.status); return r; };
    const pr = await get('https://api.minecraftservices.com/minecraft/profile/lookup/name/' + encodeURIComponent(nick)); if (!pr) throw new Error('Игрок «' + nick + '» не найден');
    const id = (await pr.json()).id;
    const sr = await get('https://sessionserver.mojang.com/session/minecraft/profile/' + id); if (!sr) throw new Error('Профиль игрока недоступен');
    const prop = ((await sr.json()).properties || []).find(p => p.name === 'textures'); if (!prop) throw new Error('У игрока нет скина');
    const tex = JSON.parse(Buffer.from(prop.value, 'base64').toString('utf8')).textures || {};
    if (!tex.SKIN || !/^https?:\/\/textures\.minecraft\.net\//.test(tex.SKIN.url)) throw new Error('У игрока стандартный скин');
    const img = await fetch(tex.SKIN.url.replace(/^http:/, 'https:')); if (!img.ok) throw new Error('Не удалось скачать скин');
    const buf = Buffer.from(await img.arrayBuffer()); if (buf.length > 300000) throw new Error('Слишком большой файл');
    return { ok: true, name: nick, slim: !!(tex.SKIN.metadata && tex.SKIN.metadata.model === 'slim'), data: 'data:image/png;base64,' + buf.toString('base64') };
  });
  handle('acc:setSkin', (accountId, skinId) => { store.accounts.write(store.accounts.read().map(a => a.id === accountId ? { ...a, skinId: skinId || null } : a)); return pubAcc(); });

  /* ---------- новости, диагностика, очистка ---------- */
  const diagTargets = () => { const s = store.getSettings(); const t = instList().map(i => ({ version: i.version, loader: i.loader })); if (s.selectedVersion) t.push({ version: s.selectedVersion, loader: s.selectedLoader || 'vanilla' }); return t; };
  handle('diag:run', wrap(async () => ({ items: await core.diag.run(root(), instList().map(i => ({ id: i.id, name: i.name, version: i.version, loader: i.loader }))) })));
  handle('diag:repair', async (o) => {
    if (job) return { ok: false, error: 'Дождитесь завершения текущей операции' };
    const ac = new AbortController(); job = { ac, running: false, instanceId: o.instanceId || null };
    try { await core.game.prepare(root(), { versionId: String(o.versionId), loader: o.loader || 'vanilla', instanceId: o.instanceId, repair: true }, { emit: p => send('mc:progress', p), signal: ac.signal }); return { ok: true }; }
    catch (e) { return { ok: false, error: ac.signal.aborted ? 'Отменено' : e.message }; }
    finally { job = null; }
  });
  handle('clean:scan', wrap(async () => { const s = await core.clean.scan(root(), diagTargets()); return { cats: s.cats, total: s.total }; }));
  handle('clean:run', async (cats) => {
    if (job) return { ok: false, error: 'Закройте игру и дождитесь окончания операций' };
    const allow = ['versions', 'libraries', 'assets', 'java', 'cache'], want = (Array.isArray(cats) ? cats : []).filter(c => allow.includes(c));
    if (!want.length) return { ok: false, error: 'Ничего не выбрано' };
    job = { ac: new AbortController(), running: false };
    try { return { ok: true, ...(await core.clean.run(root(), diagTargets(), want)) }; } catch (e) { return { ok: false, error: e.message }; } finally { job = null; }
  });

  /* ---------- диск и прочее ---------- */
  handle('disk:usage', async () => {
    const r = root(), parts = { versions: 0, libraries: 0, assets: 0, runtimes: 0, instances: 0, cache: 0 };
    const walk = async (d) => { let n = 0; let ents; try { ents = await fs.promises.readdir(d, { withFileTypes: true }); } catch { return 0; }
      for (const e of ents) { const p = path.join(d, e.name); if (e.isDirectory()) n += await walk(p); else try { n += (await fs.promises.stat(p)).size; } catch {} } return n; };
    for (const k of Object.keys(parts)) parts[k] = await walk(path.join(r, k));
    let free = null, total = null; try { const st = fs.statfsSync(r.length ? (fs.existsSync(r) ? r : path.dirname(r)) : r); free = st.bavail * st.bsize; total = st.blocks * st.bsize; } catch {}
    return { ok: true, root: r, parts, used: Object.values(parts).reduce((a, b) => a + b, 0), free, total };
  });
  handle('app:info', () => ({ version: app.getVersion(), platform: process.platform, dataDir: app.getPath('userData'), gameRoot: root(), memTotal: require('os').totalmem() }));
  handle('app:pickDir', async () => { const r = await dialog.showOpenDialog(getWindow(), { properties: ['openDirectory', 'createDirectory'], title: 'Папка данных Minecraft' }); return { path: r.canceled ? null : r.filePaths[0] }; });
  handle('app:openDataDir', () => shell.openPath(root()));
  handle('app:openExternal', (u) => { if (!/^https:\/\//.test(u)) return false; shell.openExternal(u); return true; });
}

module.exports = { register };
