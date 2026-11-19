// Экспорт сборки в .mrpack (Modrinth): моды, ресурс-паки и шейдеры, найденные на Modrinth, — ссылками;
// остальное и настройки (config) — внутрь архива (overrides). Личные данные (аккаунты, options.txt, миры) не включаются.
const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const { hashFile } = require('./net');
const mr = require('./modrinth');
const loaders = require('./loaders');

const LOADER_KEY = { fabric: 'fabric-loader', quilt: 'quilt-loader', forge: 'forge', neoforge: 'neoforge' };
const MAX_OVERRIDES = 400 * 1048576;

function walk(dir, base = dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, base, out); else out.push({ abs: p, rel: path.relative(base, p).split(path.sep).join('/'), size: fs.statSync(p).size });
  }
  return out;
}

// Версия загрузчика: закреплённая в сборке, затем установленная (метка), затем последняя стабильная.
async function loaderVersionOf(root, inst) {
  if (inst.loader === 'vanilla') return null;
  if (inst.loaderVersion) return inst.loaderVersion;
  try { const m = JSON.parse(fs.readFileSync(path.join(root, 'cache', 'installed', `${inst.loader}-${inst.version}.json`), 'utf8')); if (m.loaderVersion) return m.loaderVersion; } catch {}
  const list = await loaders.versionsFor(inst.loader, inst.version);
  return (list.find(x => x.stable) || list[0] || {}).version || null;
}

// opts: {name, version, summary, includeConfig, includeResources}
async function exportPack(root, inst, opts, outFile, { signal } = {}) {
  const idir = path.join(root, 'instances', inst.id);
  if (!fs.existsSync(idir)) throw new Error('У сборки ещё нет файлов — сначала запустите игру или установите моды');
  const candidates = []; // {sub, name, abs}
  const add = (sub, ext) => { const d = path.join(idir, sub); if (fs.existsSync(d)) for (const f of fs.readdirSync(d)) if (ext.test(f) && fs.statSync(path.join(d, f)).isFile()) candidates.push({ sub, name: f, abs: path.join(d, f) }); };
  add('mods', /\.jar$/i);
  if (opts.includeResources) { add('resourcepacks', /\.zip$/i); add('shaderpacks', /\.zip$/i); }
  for (const c of candidates) c.sha1 = await hashFile(c.abs, 'sha1');

  const known = candidates.length ? await mr.mrFilesBySha1(candidates.map(c => c.sha1), signal) : {};
  const files = [], zip = new AdmZip(); let overridesSize = 0, inOverrides = 0;
  for (const c of candidates) {
    const k = known[c.sha1];
    if (k) files.push({ path: `${c.sub}/${c.name}`, hashes: { sha1: c.sha1, sha512: k.sha512 }, env: { client: 'required', server: c.sub === 'mods' ? 'required' : 'unsupported' }, downloads: [k.url], fileSize: k.size });
    else { overridesSize += fs.statSync(c.abs).size; inOverrides++; zip.addLocalFile(c.abs, `overrides/${c.sub}`); }
  }
  let configFiles = 0;
  if (opts.includeConfig) for (const f of walk(path.join(idir, 'config'))) { if (f.size > 8 * 1048576) continue; overridesSize += f.size; configFiles++; zip.addLocalFile(f.abs, `overrides/config/${path.dirname(f.rel) === '.' ? '' : path.dirname(f.rel)}`.replace(/\/$/, '')); }
  if (overridesSize > MAX_OVERRIDES) throw new Error(`Файлы, которых нет на Modrinth, весят ${(overridesSize / 1048576).toFixed(0)} МБ (предел 400 МБ). Снимите «ресурс-паки и шейдеры» или уберите лишнее.`);

  const dependencies = { minecraft: inst.version };
  if (inst.loader !== 'vanilla') { const lv = await loaderVersionOf(root, inst); if (!lv) throw new Error('Не удалось определить версию загрузчика'); dependencies[LOADER_KEY[inst.loader]] = lv; }
  const index = { formatVersion: 1, game: 'minecraft', versionId: String(opts.version || '1.0.0'), name: String(opts.name || inst.name), summary: String(opts.summary || '').slice(0, 300), files, dependencies };
  zip.addFile('modrinth.index.json', Buffer.from(JSON.stringify(index, null, 2), 'utf8'));
  const tmp = outFile + '.part'; zip.writeZip(tmp); fs.renameSync(tmp, outFile);
  return { linked: files.length, inArchive: inOverrides, config: configFiles, size: fs.statSync(outFile).size, loader: dependencies };
}

module.exports = { exportPack };
