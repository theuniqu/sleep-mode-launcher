// Резервные копии миров: архивы zip через системный tar (потоково, без загрузки мира в память).
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

// Системный bsdtar (Windows 10+); на других ОС — tar из PATH. Не берём tar из PATH на Windows: там может оказаться GNU tar (Git) с другим синтаксисом путей.
const TAR = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\Windows', 'System32', 'tar.exe') : 'tar';
const savesDir = (root, id) => path.join(root, 'instances', id, 'saves');
const backupsDir = (root, id) => path.join(root, 'instances', id, 'backups');
const safe = (n) => { if (!n || /[\\/:*?"<>|]/.test(n) || n === '.' || n === '..') throw new Error('Недопустимое имя'); return n; };
const stamp = (d = new Date()) => { const p = (x) => String(x).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; };

function tar(args, cwd) {
  return new Promise((resolve, reject) => {
    const p = spawn(TAR, args, { cwd, windowsHide: true });
    let err = ''; p.stderr.on('data', d => err += d);
    p.on('error', e => reject(new Error('Не удалось запустить tar: ' + e.message)));
    p.on('close', c => c === 0 ? resolve() : reject(new Error('tar: ' + (err.trim().split('\n')[0] || 'код ' + c))));
  });
}

function worlds(root, id) {
  const d = savesDir(root, id); if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d, { withFileTypes: true }).filter(e => e.isDirectory() && fs.existsSync(path.join(d, e.name, 'level.dat')))
    .map(e => ({ name: e.name, modified: fs.statSync(path.join(d, e.name, 'level.dat')).mtimeMs }))
    .sort((a, b) => b.modified - a.modified);
}

function backups(root, id) {
  const d = backupsDir(root, id); if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d).filter(f => /__\d{8}-\d{6}\.zip$/.test(f)).map(f => {
    const st = fs.statSync(path.join(d, f)); return { file: f, world: f.replace(/__\d{8}-\d{6}\.zip$/, ''), time: st.mtimeMs, size: st.size };
  }).sort((a, b) => b.time - a.time);
}

// tar.exe плохо принимает юникод в аргументах: архивируем из папки мира (cwd задаётся без потерь) и
// передаём только ASCII-пути относительно неё; нужное имя файл получает переименованием средствами Node.
const rnd = () => Math.random().toString(36).slice(2, 8);
const rel = (from, to) => path.relative(from, to).split(path.sep).join('/');

async function create(root, id, world, { keep = 5 } = {}) {
  safe(world);
  const wdir = path.join(savesDir(root, id), world);
  if (!fs.existsSync(path.join(wdir, 'level.dat'))) throw new Error('Мир не найден: ' + world);
  const dir = backupsDir(root, id); fs.mkdirSync(dir, { recursive: true });
  let when = new Date(), file = `${world}__${stamp(when)}.zip`;
  while (fs.existsSync(path.join(dir, file))) { when = new Date(when.getTime() + 1000); file = `${world}__${stamp(when)}.zip`; } // имя уникально: не затираем соседнюю копию
  const out = path.join(dir, file), tmp = path.join(dir, `bk-${rnd()}.part`);
  try { await tar(['-a', '-cf', rel(wdir, tmp), '.'], wdir); fs.renameSync(tmp, out); }
  catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
  prune(root, id, world, keep);
  return file;
}

function prune(root, id, world, keep) {
  const mine = backups(root, id).filter(b => b.world === world);
  for (const b of mine.slice(keep)) fs.rmSync(path.join(backupsDir(root, id), b.file), { force: true });
}

// Восстановление: сначала копия текущего состояния (страховка), затем замена мира содержимым архива.
async function restore(root, id, file) {
  safe(file);
  const b = backups(root, id).find(x => x.file === file); if (!b) throw new Error('Копия не найдена');
  const world = b.world, wdir = path.join(savesDir(root, id), world), bdir = backupsDir(root, id);
  if (fs.existsSync(path.join(wdir, 'level.dat'))) await create(root, id, world, { keep: 10 });
  const tmpZip = path.join(bdir, `rs-${rnd()}.zip`), stage = path.join(bdir, `.restore-${rnd()}`);
  fs.copyFileSync(path.join(bdir, file), tmpZip); fs.mkdirSync(stage, { recursive: true });
  try {
    await tar(['-xf', rel(stage, tmpZip)], stage);
    if (!fs.existsSync(path.join(stage, 'level.dat'))) throw new Error('Архив повреждён: нет level.dat');
    fs.rmSync(wdir, { recursive: true, force: true });
    fs.mkdirSync(savesDir(root, id), { recursive: true });
    fs.renameSync(stage, wdir);
  } finally { fs.rmSync(tmpZip, { force: true }); fs.rmSync(stage, { recursive: true, force: true }); }
  return world;
}

function removeBackup(root, id, file) { safe(file); fs.rmSync(path.join(backupsDir(root, id), file), { force: true }); return true; }

// Автокопия: только изменившиеся с последней копии миры.
async function autoBackup(root, id, keep = 5) {
  const have = backups(root, id), made = [];
  for (const w of worlds(root, id)) {
    const last = have.find(b => b.world === w.name);
    if (!last || w.modified > last.time) { try { made.push(await create(root, id, w.name, { keep })); } catch {} }
  }
  return made;
}

module.exports = { worlds, backups, create, restore, removeBackup, autoBackup };
