// Импорт сборок CurseForge (.zip с manifest.json): моды по projectID/fileID, затем overrides.
// Ключ API не нужен: ссылка скачивания берётся с публичной страницы curseforge.com (редирект на CDN).
// Ограничения (неофициальный путь): хэш файла проверить нельзя, тип файла определяется по расширению.
const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const { downloadFile, Tracker, UA } = require('./net');
const { inside } = require('./mrpack');

const CDN = /^https:\/\/(edge|mediafilez)\.forgecdn\.net\//;
const LOADER_PREFIX = { forge: 'forge', neoforge: 'neoforge', fabric: 'fabric', quilt: 'quilt' };

function isCurseForgePack(file) {
  try { const z = new AdmZip(file); const e = z.getEntry('manifest.json'); if (!e) return false; const m = JSON.parse(e.getData().toString('utf8')); return m.manifestType === 'minecraftModpack' && !!m.minecraft; } catch { return false; }
}

function readManifest(file) {
  const zip = new AdmZip(file), e = zip.getEntry('manifest.json'); if (!e) throw new Error('В архиве нет manifest.json');
  const m = JSON.parse(e.getData().toString('utf8'));
  if (m.manifestType !== 'minecraftModpack' || !m.minecraft || !m.minecraft.version) throw new Error('Это не сборка CurseForge');
  const primary = (m.minecraft.modLoaders || []).find(l => l.primary) || (m.minecraft.modLoaders || [])[0];
  let loader = 'vanilla', loaderVersion = null;
  if (primary) {
    const mm = String(primary.id).match(/^(forge|neoforge|fabric|quilt)-(.+)$/i);
    if (mm) { loader = LOADER_PREFIX[mm[1].toLowerCase()]; loaderVersion = mm[2]; }
  }
  return { zip, manifest: m, name: m.name, version: m.version, mc: m.minecraft.version, loader, loaderVersion, files: (m.files || []).filter(f => f.required !== false), overrides: m.overrides || 'overrides' };
}

// Публичная ссылка скачивания -> прямой адрес CDN (редирект не выполняем, читаем Location).
async function resolveDownload(projectID, fileID, signal) {
  const url = `https://www.curseforge.com/api/v1/mods/${+projectID}/files/${+fileID}/download`;
  let loc = null;
  for (let a = 0; a < 3 && !loc; a++) {
    const r = await fetch(url, { redirect: 'manual', signal, headers: { 'User-Agent': UA } });
    loc = r.headers.get('location');
    if (!loc && (r.status >= 500 || r.status === 429)) { await new Promise(x => setTimeout(x, 700 * (a + 1))); continue; }
    if (!loc) throw new Error(r.status === 404 ? `Файл ${fileID} не найден на CurseForge (проект ${projectID})` : `CurseForge ответил ${r.status} для файла ${fileID}`);
  }
  const clean = loc.split('?')[0];
  if (!CDN.test(clean)) throw new Error('Недоверенный адрес скачивания: ' + new URL(clean).host);
  const name = decodeURIComponent(clean.split('/').pop());
  if (!/^[^\\/:*?"<>|]+$/.test(name)) throw new Error('Недопустимое имя файла: ' + name);
  return { url: loc, name };
}

async function applyPack(info, instDir, { signal, onProgress } = {}) {
  fs.mkdirSync(instDir, { recursive: true });
  const t = new Tracker(onProgress); t.begin('cf', 'Загрузка модов сборки', 1);
  t.addWork(info.files.length, 0);
  const queue = info.files.slice(), failed = [];
  const worker = async () => {
    while (queue.length) {
      if (signal && signal.aborted) throw Object.assign(new Error('Отменено'), { name: 'AbortError' });
      const f = queue.shift();
      try {
        const { url, name } = await resolveDownload(f.projectID, f.fileID, signal);
        const sub = /\.jar$/i.test(name) ? 'mods' : /\.zip$/i.test(name) ? 'resourcepacks' : 'mods';
        const dest = inside(instDir, `${sub}/${name}`);
        if (!(fs.existsSync(dest) && fs.statSync(dest).size > 0)) await downloadFile(url, dest, { signal, onBytes: n => t.bytes(n) });
      } catch (e) { if (e.name === 'AbortError') throw e; failed.push(`${f.projectID}/${f.fileID}: ${e.message}`); }
      t.file();
    }
  };
  await Promise.all([worker(), worker(), worker(), worker(), worker()]);
  if (failed.length > Math.max(3, info.files.length * 0.1)) throw new Error(`Не удалось скачать ${failed.length} из ${info.files.length} файлов. Первая ошибка: ${failed[0]}`);
  let extracted = 0; const prefix = info.overrides.replace(/\/+$/, '') + '/';
  for (const e of info.zip.getEntries()) {
    if (e.isDirectory || !e.entryName.startsWith(prefix)) continue;
    const dest = inside(instDir, e.entryName.slice(prefix.length));
    fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, e.getData()); extracted++;
  }
  return { files: info.files.length - failed.length, failed, overrides: extracted };
}

module.exports = { isCurseForgePack, readManifest, resolveDownload, applyPack };
