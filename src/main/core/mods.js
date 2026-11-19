// Моды сборки: список, включение/отключение (.jar <-> .jar.disabled), установка, удаление, обновления.
const fs = require('fs');
const path = require('path');
const { hashFile, downloadFile, Tracker } = require('./net');
const mr = require('./modrinth');

const modsDir = (root, id) => path.join(root, 'instances', id, 'mods');
const safeName = n => { if (!/^[^\\/:*?"<>|]+\.jar(\.disabled)?$/i.test(n)) throw new Error('Недопустимое имя файла'); return n; };

async function list(root, instId, { identify = true, signal } = {}) {
  const dir = modsDir(root, instId);
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir).filter(n => /\.jar(\.disabled)?$/i.test(n));
  const cacheFile = path.join(root, 'instances', instId, '.sml-mods.json');
  let cache = {}; try { cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch {}
  const rows = [];
  for (const f of files) {
    const st = fs.statSync(path.join(dir, f));
    const key = `${f}:${st.size}:${Math.floor(st.mtimeMs)}`;
    if (!cache[key] || !cache[key].sha1) cache[key] = { sha1: await hashFile(path.join(dir, f), 'sha1') };
    rows.push({ file: f, enabled: !f.endsWith('.disabled'), size: st.size, sha1: cache[key].sha1, key });
  }
  if (identify) {
    const need = rows.filter(r => !('info' in cache[r.key])).map(r => r.sha1);
    if (need.length) {
      try { const info = await mr.mrIdentify([...new Set(need)], signal); for (const r of rows) if (!('info' in cache[r.key])) cache[r.key].info = info[r.sha1] || null; }
      catch { /* нет сети — покажем имена файлов */ }
    }
  }
  fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
  const alive = new Set(rows.map(r => r.key));
  for (const k of Object.keys(cache)) if (!alive.has(k)) delete cache[k];
  fs.writeFileSync(cacheFile, JSON.stringify(cache));
  return rows.map(r => ({ file: r.file, enabled: r.enabled, size: r.size, sha1: r.sha1, info: cache[r.key].info || null }));
}

function toggle(root, instId, file) {
  safeName(file);
  const dir = modsDir(root, instId), from = path.join(dir, file);
  const to = file.endsWith('.disabled') ? from.slice(0, -9) : from + '.disabled';
  fs.renameSync(from, to);
  return path.basename(to);
}
function remove(root, instId, file) { safeName(file); fs.rmSync(path.join(modsDir(root, instId), file), { force: true }); return true; }

// plan: из mr.mrPlan / mr.mrPlanFile. Скачивает с проверкой sha1; sub — подпапка сборки, ext — допустимое расширение.
async function installPlan(root, instId, plan, { signal, onProgress, sub = 'mods', ext = /\.jar$/i } = {}) {
  const dir = path.join(root, 'instances', instId, sub);
  fs.mkdirSync(dir, { recursive: true });
  const t = new Tracker(onProgress); t.begin('mods', 'Установка', 1);
  t.addWork(plan.length, plan.reduce((s, x) => s + (x.size || 0), 0));
  const done = [];
  for (const p of plan) {
    if (!/^[^\\/:*?"<>|]+$/.test(p.file) || !ext.test(p.file)) throw new Error('Недопустимое имя файла: ' + p.file);
    if (!/^https:\/\/(cdn\.modrinth\.com)\//.test(p.url)) throw new Error('Недоверенный источник файла: ' + new URL(p.url).host);
    await downloadFile(p.url, path.join(dir, p.file), { sha1: p.sha1, signal, onBytes: n => t.bytes(n) });
    t.file(); done.push(p.file);
  }
  return done;
}

const RES_DIRS = { resourcepack: 'resourcepacks', shader: 'shaderpacks' };
function listRes(root, instId, kind) {
  const sub = RES_DIRS[kind]; if (!sub) throw new Error('Неизвестный тип');
  const dir = path.join(root, 'instances', instId, sub); if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isFile() || e.isDirectory()).map(e => ({ file: e.name, size: e.isFile() ? fs.statSync(path.join(dir, e.name)).size : 0, dir: e.isDirectory() }));
}
function removeRes(root, instId, kind, file) {
  const sub = RES_DIRS[kind]; if (!sub || !/^[^\\/:*?"<>|]+$/.test(file) || file === '..') throw new Error('Недопустимое имя');
  fs.rmSync(path.join(root, 'instances', instId, sub, file), { recursive: true, force: true }); return true;
}

async function checkUpdates(root, instId, { loader, mc }, signal) {
  const rows = (await list(root, instId, { identify: false })).filter(r => r.enabled);
  const upd = await mr.mrUpdates(rows.map(r => r.sha1), { loader, mc }, signal);
  const out = {}; for (const r of rows) if (upd[r.sha1]) out[r.file] = upd[r.sha1];
  return out;
}
// Обновление одного мода: качаем новый файл, старый удаляем.
async function applyUpdate(root, instId, file, upd, { signal } = {}) {
  const dir = modsDir(root, instId);
  await installPlan(root, instId, [{ file: upd.file, url: upd.url, sha1: upd.sha1, size: upd.size }], { signal });
  if (upd.file !== file) fs.rmSync(path.join(dir, safeName(file)), { force: true });
  return upd.file;
}

module.exports = { modsDir, list, toggle, remove, installPlan, listRes, removeRes, checkUpdates, applyUpdate };
