// Установка сборок Modrinth (.mrpack): индекс, загрузка файлов с проверкой sha1, overrides.
const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const { fetchJson, downloadFile, Tracker } = require('./net');
const mr = require('./modrinth');

const HOSTS = /^https:\/\/(cdn\.modrinth\.com|github\.com|raw\.githubusercontent\.com|gitlab\.com)\//;
const LOADER_DEPS = { 'fabric-loader': 'fabric', 'quilt-loader': 'quilt', forge: 'forge', neoforge: 'neoforge' };

// Безопасный путь внутри каталога сборки (защита от ../ и абсолютных путей).
function inside(base, rel) {
  const p = path.resolve(base, rel);
  if (path.isAbsolute(rel) || /^[a-zA-Z]:/.test(rel) || (p !== base && !p.startsWith(base + path.sep))) throw new Error('Недопустимый путь в сборке: ' + rel);
  return p;
}

// Находит версию сборки и скачивает .mrpack. Возвращает {title, file, index, zip}.
async function fetchPack(root, projectId, signal) {
  const vers = await mr.mrVersions(projectId, {}, signal);
  const v = vers.find(x => x.version_type === 'release') || vers[0];
  if (!v) throw new Error('У сборки нет версий');
  const f = v.files.find(x => x.primary) || v.files[0];
  if (!/\.mrpack$/i.test(f.filename)) throw new Error('Файл сборки не в формате .mrpack');
  if (!/^https:\/\/cdn\.modrinth\.com\//.test(f.url)) throw new Error('Недоверенный источник сборки');
  const file = path.join(root, 'cache', 'packs', f.filename);
  await downloadFile(f.url, file, { sha1: f.hashes.sha1, signal });
  return { version: v, file };
}

function readIndex(file) {
  const zip = new AdmZip(file);
  const e = zip.getEntry('modrinth.index.json'); if (!e) throw new Error('В архиве нет modrinth.index.json');
  const index = JSON.parse(e.getData().toString('utf8'));
  const deps = index.dependencies || {};
  const mc = deps.minecraft; if (!mc) throw new Error('В сборке не указана версия Minecraft');
  let loader = 'vanilla', loaderVersion = null;
  for (const [k, l] of Object.entries(LOADER_DEPS)) if (deps[k]) { loader = l; loaderVersion = deps[k]; }
  return { zip, index, mc, loader, loaderVersion };
}

// Скачивает файлы сборки и распаковывает overrides в каталог экземпляра.
async function applyPack(info, instDir, { signal, onProgress } = {}) {
  fs.mkdirSync(instDir, { recursive: true });
  const files = (info.index.files || []).filter(f => !(f.env && f.env.client === 'unsupported'));
  const t = new Tracker(onProgress); t.begin('pack', 'Загрузка файлов сборки', 1);
  t.addWork(files.length, files.reduce((s, f) => s + (f.fileSize || 0), 0));
  const queue = files.slice();
  const worker = async () => {
    while (queue.length) {
      if (signal && signal.aborted) throw Object.assign(new Error('Отменено'), { name: 'AbortError' });
      const f = queue.shift();
      const dest = inside(instDir, f.path);
      const url = (f.downloads || []).find(u => HOSTS.test(u));
      if (!url) throw new Error('Нет доверенного источника для ' + f.path);
      const sha1 = f.hashes && f.hashes.sha1;
      let ok = false; try { ok = fs.existsSync(dest) && fs.statSync(dest).size === f.fileSize; } catch {}
      if (!ok) await downloadFile(url, dest, { sha1, signal, onBytes: n => t.bytes(n) }); else t.bytes(f.fileSize || 0);
      t.file();
    }
  };
  await Promise.all([worker(), worker(), worker(), worker(), worker(), worker()]);
  let extracted = 0;
  for (const e of info.zip.getEntries()) {
    const m = e.entryName.match(/^(overrides|client-overrides)\/(.+)$/);
    if (!m || e.isDirectory) continue;
    const dest = inside(instDir, m[2]);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, e.getData()); extracted++;
  }
  return { files: files.length, overrides: extracted };
}

module.exports = { fetchPack, readIndex, applyPack, inside };
