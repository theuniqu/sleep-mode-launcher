// Загрузчики модов.
//  Fabric / Quilt — профиль version.json из официальных meta-API (inheritsFrom).
//  Forge / NeoForge — официальные установщики (installer.jar --installClient), проверка SHA-1.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { fetchJson, downloadFile, UA } = require('./net');

const API = {
  fabric: 'https://meta.fabricmc.net/v2/versions/loader',
  quilt: 'https://meta.quiltmc.org/v3/versions/loader'
};
const INSTALLER_LOADERS = ['forge', 'neoforge'];
const SUPPORTED = [...Object.keys(API), ...INSTALLER_LOADERS];
const FORGE_MAVEN = 'https://maven.minecraftforge.net/net/minecraftforge/forge';
const NEO_MAVEN = 'https://maven.neoforged.net/releases/net/neoforged/neoforge';
const mem = {};

async function text(url, signal) {
  const r = await fetch(url, { signal, headers: { 'User-Agent': UA } });
  if (!r.ok) throw new Error(`HTTP ${r.status}: ${url}`);
  return (await r.text()).trim();
}

// ---- NeoForge: версия загрузчика -> версия Minecraft ----
function neoMc(v) {
  const m = v.match(/^(\d+)\.(\d+)\.(\d+)(?:\.(\d+))?/); if (!m) return null;
  const [A, B, C] = [+m[1], +m[2], +m[3]];
  if (A >= 26) return `${A}.${B}${C ? '.' + C : ''}`;     // новая схема: 26.3.0.113 -> 26.3
  if (A < 20) return null;                                  // 0.25w..craftmine и т.п.
  return `1.${A}${B ? '.' + B : ''}`;                       // 21.1.77 -> 1.21.1
}

async function allForge(signal) {
  if (mem.forge) return mem.forge;
  const xml = await text('https://maven.minecraftforge.net/net/minecraftforge/forge/maven-metadata.xml', signal);
  const promos = (await fetchJson('https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json', { signal })).promos;
  const out = [...xml.matchAll(/<version>([^<]+)<\/version>/g)].map(m => {
    const full = m[1], i = full.indexOf('-'), mc = full.slice(0, i), ver = full.slice(i + 1);
    const base = ver.split('-')[0];
    return { mc, version: base, full, stable: promos[`${mc}-recommended`] === base };
  });
  return (mem.forge = out);
}
async function allNeo(signal) {
  if (mem.neoforge) return mem.neoforge;
  const j = await fetchJson('https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge', { signal });
  const out = j.versions.map(v => ({ mc: neoMc(v), version: v, full: v, stable: !/-(beta|alpha|rc)/i.test(v) })).filter(x => x.mc);
  return (mem.neoforge = out);
}

// Версии загрузчика для выбранной версии Minecraft, новые первыми (пусто — загрузчик её не поддерживает).
async function versionsFor(loader, mc, signal) {
  if (API[loader]) {
    // 400/404 у meta-API значит «для этой версии Minecraft загрузчика нет», а не сбой
    const arr = await fetchJson(`${API[loader]}/${encodeURIComponent(mc)}`, { signal }).catch(e => { if (e.status === 400 || e.status === 404) return []; throw e; });
    return arr.map(x => ({ version: x.loader.version, stable: loader === 'quilt' ? !/-/.test(x.loader.version) : !!x.loader.stable }));
  }
  if (loader === 'forge' || loader === 'neoforge') {
    const all = await (loader === 'forge' ? allForge(signal) : allNeo(signal));
    return all.filter(x => x.mc === mc).reverse().map(x => ({ version: x.version, stable: x.stable, full: x.full }));
  }
  throw new Error(`Неизвестный загрузчик: ${loader}`);
}
// Для каких версий Minecraft доступен загрузчик (для фильтрации списка в интерфейсе).
async function minecraftVersionsFor(loader, signal) {
  if (API[loader]) { const r = await fetchJson(API[loader].replace('/loader', '/game'), { signal }); return r.map(x => x.version); }
  const all = await (loader === 'forge' ? allForge(signal) : allNeo(signal));
  return [...new Set(all.map(x => x.mc))];
}

async function installProfile(root, loader, mc, loaderVersion, signal) {
  const list = await versionsFor(loader, mc, signal);
  if (!list.length) throw new Error(`${loader[0].toUpperCase() + loader.slice(1)} недоступен для Minecraft ${mc}`);
  const pick = loaderVersion ? list.find(x => x.version === loaderVersion) : (list.find(x => x.stable) || list[0]);
  if (!pick) throw new Error(`Версия ${loader} ${loaderVersion} не найдена для ${mc}`);
  const prof = await fetchJson(`${API[loader]}/${encodeURIComponent(mc)}/${encodeURIComponent(pick.version)}/profile/json`, { signal });
  const dir = path.join(root, 'versions', prof.id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, prof.id + '.json'), JSON.stringify(prof));
  return { id: prof.id, loaderVersion: pick.version };
}

// Forge / NeoForge. Установщик сам докачивает библиотеки и прогоняет процессоры (патч клиента).
async function installWithInstaller(root, loader, mc, loaderVersion, { javaPath, tracker, signal, onLine = () => {} }) {
  const list = await versionsFor(loader, mc, signal);
  if (!list.length) throw new Error(`${loader === 'forge' ? 'Forge' : 'NeoForge'} недоступен для Minecraft ${mc}`);
  const pick = loaderVersion ? list.find(x => x.version === loaderVersion) : (list.find(x => x.stable) || list[0]);
  if (!pick) throw new Error(`Версия ${loader} ${loaderVersion} не найдена для ${mc}`);

  const marker = path.join(root, 'cache', 'loaders', `${loader}-${pick.full}.json`);
  try { const m = JSON.parse(fs.readFileSync(marker, 'utf8')); if (fs.existsSync(path.join(root, 'versions', m.id, m.id + '.json'))) return { id: m.id, loaderVersion: pick.version }; } catch {}

  tracker.begin('loader', `Установка ${loader === 'forge' ? 'Forge' : 'NeoForge'} ${pick.version}`, 0.12);
  const base = loader === 'forge' ? `${FORGE_MAVEN}/${pick.full}/forge-${pick.full}` : `${NEO_MAVEN}/${pick.full}/neoforge-${pick.full}`;
  const jar = path.join(root, 'cache', 'installers', `${loader}-${pick.full}-installer.jar`);
  const sha1 = (await text(base + '-installer.jar.sha1', signal)).split(/\s/)[0];
  tracker.addWork(1, 0);
  await downloadFile(base + '-installer.jar', jar, { sha1, signal, onBytes: () => {} });
  tracker.file();

  const profiles = path.join(root, 'launcher_profiles.json'); // установщик требует этот файл
  if (!fs.existsSync(profiles)) fs.writeFileSync(profiles, JSON.stringify({ profiles: {}, version: 3 }));
  const vdir = path.join(root, 'versions');
  const before = new Set(fs.existsSync(vdir) ? fs.readdirSync(vdir) : []);

  await new Promise((resolve, reject) => {
    const p = spawn(javaPath, ['-jar', jar, '--installClient', root], { cwd: root, windowsHide: true });
    const tail = [];
    const onData = d => String(d).split(/\r?\n/).filter(Boolean).forEach(l => { tail.push(l); if (tail.length > 40) tail.shift(); onLine(l); tracker.cur.label = `Установка ${loader === 'forge' ? 'Forge' : 'NeoForge'}: ${l.slice(0, 60)}`; tracker.push(); });
    p.stdout.on('data', onData); p.stderr.on('data', onData);
    if (signal) signal.addEventListener('abort', () => { try { p.kill(); } catch {} reject(Object.assign(new Error('Отменено'), { name: 'AbortError' })); }, { once: true });
    p.on('error', reject);
    p.on('close', code => code === 0 ? resolve() : reject(new Error(`Установщик ${loader} завершился с кодом ${code}: ${tail.slice(-3).join(' | ')}`)));
  });

  const fresh = fs.readdirSync(vdir).filter(n => !before.has(n) && fs.existsSync(path.join(vdir, n, n + '.json')));
  let id = fresh.find(n => n.toLowerCase().includes(loader));
  if (!id) id = fs.readdirSync(vdir).find(n => n.toLowerCase().includes(loader) && n.includes(pick.version));
  if (!id) throw new Error('Установщик отработал, но профиль версии не найден');
  fs.mkdirSync(path.dirname(marker), { recursive: true });
  fs.writeFileSync(marker, JSON.stringify({ id }));
  return { id, loaderVersion: pick.version };
}

module.exports = { SUPPORTED, INSTALLER_LOADERS, versionsFor, minecraftVersionsFor, installProfile, installWithInstaller, neoMc };
