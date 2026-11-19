// Каталог версий Mojang: кэш, автообновление, разбор version.json (с наследованием для загрузчиков).
const fs = require('fs');
const path = require('path');
const { fetchJson, downloadFile, fileValid } = require('./net');

const MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const TTL = 60 * 60 * 1000;
let mem = null;

async function manifest(root, { force = false, signal } = {}) {
  const cache = path.join(root, 'cache', 'version_manifest_v2.json');
  const read = () => { try { return JSON.parse(fs.readFileSync(cache, 'utf8')); } catch { return null; } };
  if (!force && mem && Date.now() - mem.t < TTL) return mem.data;
  const disk = read();
  const fresh = disk && Date.now() - fs.statSync(cache).mtimeMs < TTL;
  if (!force && fresh) { mem = { t: Date.now(), data: disk }; return { ...disk, cached: true }; }
  try {
    const data = await fetchJson(MANIFEST, { signal });
    fs.mkdirSync(path.dirname(cache), { recursive: true });
    fs.writeFileSync(cache, JSON.stringify(data));
    mem = { t: Date.now(), data };
    return data;
  } catch (e) {
    if (disk) return { ...disk, cached: true, offline: true };
    throw e;
  }
}

// Список для интерфейса: от новых к старым, с типами release / snapshot / old_beta / old_alpha.
async function list(root, opts) {
  const m = await manifest(root, opts);
  const versions = m.versions.slice().sort((a, b) => b.releaseTime.localeCompare(a.releaseTime))
    .map(v => ({ id: v.id, type: v.type, releaseTime: v.releaseTime }));
  return { ok: true, offline: !!m.offline, latest: m.latest, versions };
}

async function entry(root, id, opts) {
  const m = await manifest(root, opts);
  const v = m.versions.find(x => x.id === id);
  if (!v) throw new Error('Версия ' + id + ' не найдена в манифесте Mojang');
  return v;
}

const vdir = (root, id) => path.join(root, 'versions', id);

// Скачивает и проверяет version.json по sha1 из манифеста.
async function ensureVersionJson(root, id, { signal } = {}) {
  const file = path.join(vdir(root, id), id + '.json');
  let e;
  try { e = await entry(root, id, { signal }); } catch (err) { if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8')); throw err; }
  if (!(await fileValid(file, { sha1: e.sha1 }, true))) await downloadFile(e.url, file, { sha1: e.sha1, signal });
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// Версия + родитель (inheritsFrom у Fabric/Quilt/Forge): итоговый объект готов к установке/запуску.
async function resolve(root, id, { signal } = {}) {
  const file = path.join(vdir(root, id), id + '.json');
  let vj;
  if (fs.existsSync(file) && !(await entry(root, id, { signal }).catch(() => null))) vj = JSON.parse(fs.readFileSync(file, 'utf8')); // локальный профиль загрузчика
  else vj = await ensureVersionJson(root, id, { signal });
  if (!vj.inheritsFrom) return { ...vj, _base: id };
  const p = await resolve(root, vj.inheritsFrom, { signal });
  const arg = k => [...((p.arguments && p.arguments[k]) || []), ...((vj.arguments && vj.arguments[k]) || [])];
  const merged = { ...p, ...vj, libraries: [...(vj.libraries || []), ...(p.libraries || [])], _base: p._base };
  if (p.arguments || vj.arguments) merged.arguments = { game: arg('game'), jvm: arg('jvm') };
  if (!vj.minecraftArguments && p.minecraftArguments) merged.minecraftArguments = p.minecraftArguments;
  for (const k of ['assetIndex', 'assets', 'downloads', 'javaVersion']) if (!vj[k]) merged[k] = p[k];
  return merged;
}

module.exports = { manifest, list, entry, resolve, ensureVersionJson, vdir };
