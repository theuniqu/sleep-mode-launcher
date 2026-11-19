// Установка Minecraft: клиент, библиотеки, ассеты. Повторный вызов докачивает недостающее/битое.
const fs = require('fs');
const path = require('path');
const { fetchJson, downloadFile, fileValid, ensureFiles } = require('./net');

const OS = { win32: 'windows', darwin: 'osx', linux: 'linux' }[process.platform];

function ruleOk(rules, feats = {}) {
  if (!rules || !rules.length) return true;
  let ok = false;
  for (const r of rules) {
    let m = true;
    if (r.os) {
      if (r.os.name && r.os.name !== OS) m = false;
      if (r.os.arch && !((r.os.arch === 'x86') === (process.arch === 'ia32'))) m = false;
    }
    if (r.features) for (const k of Object.keys(r.features)) if (!!feats[k] !== r.features[k]) m = false;
    if (m) ok = r.action === 'allow';
  }
  return ok;
}

function mavenPath(name) { // g:a:v[:classifier][@ext]
  let ext = 'jar'; if (name.includes('@')) { [name, ext] = name.split('@'); }
  const [g, a, v, c] = name.split(':');
  return `${g.replace(/\./g, '/')}/${a}/${v}/${a}-${v}${c ? '-' + c : ''}.${ext}`;
}
const gaKey = name => name.split('@')[0].split(':').filter((_, i) => i !== 2).join(':');

// Разбор библиотек: что скачать, что в classpath, что распаковать как natives (старые версии).
function planLibraries(root, vj) {
  const items = [], cp = [], natives = [], seen = new Set();
  for (const lib of vj.libraries || []) {
    if (!ruleOk(lib.rules)) continue;
    const key = gaKey(lib.name);
    const nativeCls = lib.natives && lib.natives[OS] ? lib.natives[OS].replace('${arch}', process.arch === 'ia32' ? '32' : '64') : null;
    if (nativeCls) {
      const c = lib.downloads && lib.downloads.classifiers && lib.downloads.classifiers[nativeCls];
      if (c) { items.push({ url: c.url, dest: path.join(root, 'libraries', c.path), sha1: c.sha1, size: c.size }); natives.push({ file: path.join(root, 'libraries', c.path), exclude: (lib.extract && lib.extract.exclude) || [] }); }
    }
    let art = lib.downloads && lib.downloads.artifact;
    if (!lib.downloads) { // формат Fabric/Quilt: name + url
      const p = mavenPath(lib.name);
      art = { path: p, url: (lib.url || 'https://libraries.minecraft.net/').replace(/\/?$/, '/') + p, sha1: lib.sha1, size: lib.size };
    }
    if (!art || !art.url) continue;
    items.push({ url: art.url, dest: path.join(root, 'libraries', art.path), sha1: art.sha1, size: art.size });
    if (!seen.has(key)) { seen.add(key); cp.push(path.join(root, 'libraries', art.path)); } // у повторов побеждает первый (профиль загрузчика)
  }
  return { items, cp, natives };
}

async function installAssets(root, vj, tracker, { signal, verify }) {
  const ai = vj.assetIndex; if (!ai) return;
  const idxFile = path.join(root, 'assets', 'indexes', ai.id + '.json');
  if (!(await fileValid(idxFile, ai, true))) await downloadFile(ai.url, idxFile, { sha1: ai.sha1, signal });
  const idx = JSON.parse(fs.readFileSync(idxFile, 'utf8'));
  const objs = Object.entries(idx.objects);
  const items = objs.map(([, o]) => ({ url: `https://resources.download.minecraft.net/${o.hash.slice(0, 2)}/${o.hash}`, dest: path.join(root, 'assets', 'objects', o.hash.slice(0, 2), o.hash), sha1: o.hash, size: o.size }));
  await ensureFiles(items, tracker, { signal, verify, concurrency: 16 });
  // Старые версии (до 1.7 / pre-1.6) читают ассеты по обычным путям.
  if (idx.virtual || idx.map_to_resources) {
    const base = idx.map_to_resources ? null : path.join(root, 'assets', 'virtual', ai.id);
    for (const [name, o] of objs) {
      const src = path.join(root, 'assets', 'objects', o.hash.slice(0, 2), o.hash);
      const dst = base ? path.join(base, name) : null;
      if (dst && !fs.existsSync(dst)) { fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(src, dst); }
    }
  }
  return idx;
}

// weights: доли этапов в общем прогрессе
async function installGame(root, vj, tracker, { signal, verify = false, weights = { client: 0.3, assets: 0.5 } } = {}) {
  const plan = planLibraries(root, vj);
  tracker.begin('files', 'Загрузка клиента и библиотек', weights.client);
  const client = vj.downloads && vj.downloads.client;
  const clientJar = path.join(root, 'versions', vj._base, vj._base + '.jar');
  const items = [...plan.items];
  if (client) items.push({ url: client.url, dest: clientJar, sha1: client.sha1, size: client.size });
  await ensureFiles(items, tracker, { signal, verify });
  tracker.begin('assets', 'Загрузка ресурсов', weights.assets);
  await installAssets(root, vj, tracker, { signal, verify });
  return { ...plan, clientJar };
}

module.exports = { ruleOk, mavenPath, planLibraries, installGame, OS };
