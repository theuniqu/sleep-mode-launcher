// Очистка: находит данные, которые не нужны ни одной сборке, считает место и удаляет только выбранное.
// Принцип безопасности: «нужным» считается всё, на что ссылаются сборки и быстрый запуск; остальное — кандидат.
const fs = require('fs');
const path = require('path');
const versions = require('./versions');
const javaMgr = require('./java');
const { mavenPath } = require('./install');

const dirSize = (d) => { let n = 0; try { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); n += e.isDirectory() ? dirSize(p) : fs.statSync(p).size; } } catch {} return n; };
const markFor = (root, loader, mc) => { try { return JSON.parse(fs.readFileSync(path.join(root, 'cache', 'installed', `${loader || 'vanilla'}-${mc}.json`), 'utf8')); } catch { return null; } };

// Профили загрузчика (versions/<id>/<id>.json с inheritsFrom = версия Minecraft) для данной пары.
function loaderProfiles(root, loader, mc) {
  const re = { fabric: /^fabric-loader-/, quilt: /^quilt-loader-/, forge: /^(?!.*neoforge).*forge/i, neoforge: /neoforge/i }[loader];
  if (!re) return [];
  const out = [], vdir = path.join(root, 'versions');
  try { for (const n of fs.readdirSync(vdir)) { if (!re.test(n)) continue; try { const j = JSON.parse(fs.readFileSync(path.join(vdir, n, n + '.json'), 'utf8')); if (j.inheritsFrom === mc) out.push(n); } catch {} } } catch {}
  return out;
}

// targets: [{version, loader}] — всё, что должно остаться (сборки + быстрый запуск)
async function keepSet(root, targets) {
  const keepVersions = new Set(), libs = new Set(), assetIdx = new Set(), javaMajors = new Set(); let forgeLike = false;
  const keepMarks = new Set();
  for (const t of targets) {
    if (!t.version) continue;
    keepMarks.add(`${t.loader || 'vanilla'}-${t.version}.json`);
    const ids = [t.version]; const m = markFor(root, t.loader, t.version); if (m && m.id) ids.push(m.id);
    ids.push(...loaderProfiles(root, t.loader, t.version)); // профили загрузчика без метки установки
    for (const id of ids) {
      keepVersions.add(id);
      try {
        const vj = await versions.resolve(root, id); keepVersions.add(vj._base);
        if (vj.inheritsFrom) keepVersions.add(vj.inheritsFrom);
        if (vj.assetIndex) assetIdx.add(vj.assetIndex.id);
        javaMajors.add(javaMgr.requiredMajor(vj));
        for (const l of vj.libraries || []) {
          if (l.downloads && l.downloads.artifact) libs.add(l.downloads.artifact.path);
          for (const c of Object.values((l.downloads && l.downloads.classifiers) || {})) libs.add(c.path);
          if (!l.downloads) libs.add(mavenPath(l.name));
        }
      } catch {}
    }
    if (t.loader === 'forge' || t.loader === 'neoforge') forgeLike = true;
  }
  return { keepVersions, libs, assetIdx, javaMajors, forgeLike, keepMarks };
}

async function scan(root, targets) {
  const k = await keepSet(root, targets), items = [];
  const add = (cat, label, p, size) => items.push({ cat, label, path: path.relative(root, p).split(path.sep).join('/'), size });
  // версии
  const vdir = path.join(root, 'versions');
  if (fs.existsSync(vdir)) for (const n of fs.readdirSync(vdir)) if (!k.keepVersions.has(n)) add('versions', 'Версия ' + n, path.join(vdir, n), dirSize(path.join(vdir, n)));
  // библиотеки (с защитой файлов, которые создают установщики Forge/NeoForge)
  const ldir = path.join(root, 'libraries'), PROT = ['net/minecraftforge/', 'net/neoforged/', 'de/oceanlabs/', 'net/minecraft/'];
  const walk = (d, rel = '') => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name), r = rel ? rel + '/' + e.name : e.name; if (e.isDirectory()) walk(p, r); else if (!k.libs.has(r) && !(k.forgeLike && PROT.some(x => r.startsWith(x)))) add('libraries', 'Библиотека ' + r, p, fs.statSync(p).size); } };
  if (fs.existsSync(ldir)) walk(ldir);
  // ресурсы: индексы ненужных версий и объекты, на которые не ссылается ни один оставшийся индекс
  const idir = path.join(root, 'assets', 'indexes'), odir = path.join(root, 'assets', 'objects');
  const needHash = new Set();
  if (fs.existsSync(idir)) for (const f of fs.readdirSync(idir)) {
    const id = f.replace(/\.json$/, '');
    if (k.assetIdx.has(id)) { try { for (const o of Object.values(JSON.parse(fs.readFileSync(path.join(idir, f), 'utf8')).objects)) needHash.add(o.hash); } catch {} }
    else add('assets', 'Индекс ресурсов ' + id, path.join(idir, f), fs.statSync(path.join(idir, f)).size);
  }
  if (fs.existsSync(odir) && k.assetIdx.size) for (const sub of fs.readdirSync(odir)) for (const h of fs.readdirSync(path.join(odir, sub))) if (!needHash.has(h)) add('assets', 'Ресурс ' + h.slice(0, 8), path.join(odir, sub, h), fs.statSync(path.join(odir, sub, h)).size);
  // Java
  for (const j of await javaMgr.listInstalled(root)) if (j.managed && !k.javaMajors.has(j.major) && k.javaMajors.size) add('java', `Java ${j.major} (${j.version})`, path.join(root, 'runtimes', j.id), dirSize(path.join(root, 'runtimes', j.id)));
  // кэш
  for (const sub of ['installers', 'packs']) { const d = path.join(root, 'cache', sub); if (fs.existsSync(d)) add('cache', 'Кэш: ' + sub, d, dirSize(d)); }
  const dl = path.join(root, 'runtimes', '_download'); if (fs.existsSync(dl)) add('cache', 'Остатки загрузок Java', dl, dirSize(dl));
  const cats = {}; for (const it of items) { const c = cats[it.cat] = cats[it.cat] || { size: 0, count: 0 }; c.size += it.size; c.count++; }
  return { cats, total: items.reduce((s, i) => s + i.size, 0), items };
}

// Удаляет только перечисленные категории; пути перепроверяются повторным сканированием (не доверяем клиенту).
async function run(root, targets, categories) {
  const s = await scan(root, targets), want = new Set(categories); let freed = 0, removed = 0;
  const rootAbs = path.resolve(root) + path.sep;
  for (const it of s.items) {
    if (!want.has(it.cat)) continue;
    const abs = path.resolve(root, it.path);
    if (!abs.startsWith(rootAbs)) continue; // страховка от выхода за папку данных
    try { fs.rmSync(abs, { recursive: true, force: true }); freed += it.size; removed++; } catch {}
  }
  // пустые каталоги ресурсов/библиотек
  for (const d of [path.join(root, 'assets', 'objects'), path.join(root, 'libraries')]) pruneEmpty(d);
  return { freed, removed };
}
function pruneEmpty(d) { try { for (const e of fs.readdirSync(d, { withFileTypes: true })) if (e.isDirectory()) { const p = path.join(d, e.name); pruneEmpty(p); if (!fs.readdirSync(p).length) fs.rmdirSync(p); } } catch {} }

module.exports = { scan, run };
