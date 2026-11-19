// Оркестратор: метаданные -> Java -> файлы -> загрузчик -> запуск. Без зависимостей от Electron.
const fs = require('fs');
const path = require('path');
const versions = require('./versions');
const loaders = require('./loaders');
const javaMgr = require('./java');
const { installGame } = require('./install');
const launch = require('./launch');
const { Tracker } = require('./net');

async function chooseJava(root, opts, need, tracker, signal) {
  if (opts.javaPath) {
    const p = await javaMgr.probe(opts.javaPath);
    if (!p.ok) throw new Error('Указанная Java не запускается: ' + (p.error || ''));
    if (!javaMgr.compatible(p.major, need)) throw new Error(`Для Minecraft ${opts.versionId} нужна Java ${need}${need <= 8 ? '' : '+'}, указана ${p.major}`);
    return { path: opts.javaPath, ...p };
  }
  const found = javaMgr.pickJava([...await javaMgr.listInstalled(root), ...(opts.useSystemJava ? await javaMgr.listSystem() : [])], need, !!opts.exactJava);
  if (found) return found;
  tracker.javaWeight = 0.2;
  return javaMgr.install(root, need, tracker, signal);
}

// opts: {versionId, loader, loaderVersion, username, ramMb, instanceId, javaPath?, jvmArgs?, repair?}
async function prepare(root, opts, { emit = () => {}, log = () => {}, signal } = {}) {
  const tracker = new Tracker(emit);
  tracker.begin('meta', 'Получение метаданных', 0.02);
  const mc = opts.versionId, loader = opts.loader || 'vanilla';
  await versions.ensureVersionJson(root, mc, { signal });
  const baseVj = await versions.resolve(root, mc, { signal });
  const java = await chooseJava(root, { ...opts, exactJava: loader === 'forge' || loader === 'neoforge' }, javaMgr.requiredMajor(baseVj), tracker, signal);
  const weights = { client: 0.25, assets: 0.45 };

  let id = mc, loaderInfo = null;
  if (loader !== 'vanilla') {
    if (loaders.INSTALLER_LOADERS.includes(loader)) {
      await installGame(root, baseVj, tracker, { signal, verify: !!opts.repair, weights }); // установщику нужен ванильный клиент
      loaderInfo = await loaders.installWithInstaller(root, loader, mc, opts.loaderVersion, { javaPath: java.path, tracker, signal, onLine: l => log('[installer] ' + l) });
    } else {
      loaderInfo = await loaders.installProfile(root, loader, mc, opts.loaderVersion, signal);
    }
    id = loaderInfo.id;
  }
  const vj = await versions.resolve(root, id, { signal });
  const files = await installGame(root, vj, tracker, { signal, verify: !!opts.repair, weights });
  tracker.finish();
  const mark = markPath(root, mc, loader);
  fs.mkdirSync(path.dirname(mark), { recursive: true });
  fs.writeFileSync(mark, JSON.stringify({ id, loaderVersion: loaderInfo && loaderInfo.loaderVersion, at: Date.now() }));
  return { vj, java, files, loaderInfo, rec: javaMgr.recommend(vj, loader, { mods: opts.modCount || 0 }) };
}

const markPath = (root, mc, loader) => path.join(root, 'cache', 'installed', `${loader || 'vanilla'}-${mc}.json`);

// Что показать на кнопке: Установить / Играть / Обновить (есть более новая версия загрузчика).
async function status(root, { versionId, loader = 'vanilla' }) {
  let m; try { m = JSON.parse(fs.readFileSync(markPath(root, versionId, loader), 'utf8')); } catch { return { state: 'install' }; }
  if (!fs.existsSync(path.join(root, 'versions', m.id, m.id + '.json'))) return { state: 'install' };
  if (loader !== 'vanilla' && m.loaderVersion) {
    try {
      const list = await loaders.versionsFor(loader, versionId);
      const latest = (list.find(x => x.stable) || list[0] || {}).version;
      if (latest && latest !== m.loaderVersion) return { state: 'update', installed: m.loaderVersion, latest };
    } catch {}
  }
  return { state: 'play', installed: m.loaderVersion };
}

// Приоритет памяти: заданная явно (сборка или ручная общая) > рекомендуемая. Затем ограничения железа и Java.
function resolveRam(requested, rec, java) {
  const total = rec.totalMb || Math.floor(require('os').totalmem() / 1048576);
  let mb = requested || rec.recMb, note = null;
  const hardMax = Math.max(1024, Math.floor(total * 0.85 / 256) * 256 - 512);   // системе нужно место
  const javaMax = java && java.is64 === false ? 1536 : Infinity;                // 32-битная Java не умеет больше
  const max = Math.min(hardMax, javaMax);
  if (mb > max) { note = `Память уменьшена с ${(mb / 1024).toFixed(1)} до ${(max / 1024).toFixed(1)} ГБ: ${javaMax < hardMax ? 'у 32-битной Java предел' : 'столько нет в системе'}`; mb = max; }
  if (mb < 512) { note = 'Память увеличена до минимума 512 МБ'; mb = 512; }
  if (!note && requested && rec.minMb && requested < rec.minMb) note = `Выделено ${(requested / 1024).toFixed(1)} ГБ — меньше минимума для этой версии (${(rec.minMb / 1024).toFixed(1)} ГБ), возможны вылеты`;
  return { mb: Math.round(mb / 64) * 64, note };
}

async function play(root, opts, { emit, log, exit, signal } = {}) {
  const prep = await prepare(root, opts, { emit, log, signal });
  const gameDir = path.join(root, 'instances', opts.instanceId || 'default');
  const ram = resolveRam(opts.ramMb, prep.rec, prep.java);
  // Приоритет аргументов JVM: заданные пользователем заменяют рекомендуемые (иначе конфликт сборщиков мусора).
  const jvmArgs = (opts.extraJvm && opts.extraJvm.length) ? opts.extraJvm : (opts.jvmArgs || prep.rec.jvm);
  const cmd = launch.build(root, prep.vj, {
    username: opts.username || 'Steve', javaPath: prep.java.path, gameDir,
    ramMb: ram.mb, jvmArgs,
    auth: opts.auth || null
  });
  const proc = launch.start(cmd, { onLog: log || (() => {}), onExit: exit || (() => {}) });
  return { proc, java: prep.java, versionId: prep.vj.id, cmd, ram };
}

module.exports = { prepare, play, status, resolveRam };
