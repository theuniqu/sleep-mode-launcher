// Резервные копии миров: архивы zip через системный tar (потоково, без загрузки мира в память).
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import type { BackupEntry, WorldEntry } from '@shared/ipc'

// Системный bsdtar (Windows 10+); на других ОС — tar из PATH. На Windows tar из PATH может оказаться GNU tar (Git) с другим синтаксисом путей.
const TAR = process.platform === 'win32' ? path.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar'
export const savesDir = (root: string, id: string) => path.join(root, 'instances', id, 'saves')
export const backupsDir = (root: string, id: string) => path.join(root, 'instances', id, 'backups')

const BACKUP_RE = /__\d{8}-\d{6}\.zip$/
const safe = (n: string): string => { if (!n || /[\\/:*?"<>|]/.test(n) || n === '.' || n === '..') throw new Error('Недопустимое имя'); return n }
const p2 = (x: number) => String(x).padStart(2, '0')
export const stamp = (d = new Date()): string => `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`

function tar(args: string[], cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(TAR, args, { cwd, windowsHide: true })
    let err = ''
    p.stderr.on('data', d => { err += d })
    p.on('error', e => reject(new Error('Не удалось запустить tar: ' + e.message)))
    p.on('close', c => (c === 0 ? resolve() : reject(new Error('tar: ' + (err.trim().split('\n')[0] || `код ${c}`)))))
  })
}

export function worlds(root: string, id: string): WorldEntry[] {
  const d = savesDir(root, id)
  if (!fs.existsSync(d)) return []
  return fs.readdirSync(d, { withFileTypes: true })
    .filter(e => e.isDirectory() && fs.existsSync(path.join(d, e.name, 'level.dat')))
    .map(e => ({ name: e.name, modified: fs.statSync(path.join(d, e.name, 'level.dat')).mtimeMs }))
    .sort((a, b) => b.modified - a.modified)
}

export function backups(root: string, id: string): BackupEntry[] {
  const d = backupsDir(root, id)
  if (!fs.existsSync(d)) return []
  return fs.readdirSync(d).filter(f => BACKUP_RE.test(f)).map(f => {
    const st = fs.statSync(path.join(d, f))
    return { file: f, world: f.replace(BACKUP_RE, ''), time: st.mtimeMs, size: st.size }
  }).sort((a, b) => b.time - a.time)
}

// tar.exe плохо принимает юникод в аргументах: архивируем из папки мира (cwd задаётся без потерь) и передаём только
// ASCII-пути относительно неё; нужное имя файл получает переименованием средствами Node.
const rnd = () => Math.random().toString(36).slice(2, 8)
const rel = (from: string, to: string) => path.relative(from, to).split(path.sep).join('/')

export async function create(root: string, id: string, world: string, { keep = 5 }: { keep?: number } = {}): Promise<string> {
  safe(world)
  const wdir = path.join(savesDir(root, id), world)
  if (!fs.existsSync(path.join(wdir, 'level.dat'))) throw new Error('Мир не найден: ' + world)
  const dir = backupsDir(root, id)
  fs.mkdirSync(dir, { recursive: true })
  let when = new Date()
  let file = `${world}__${stamp(when)}.zip`
  while (fs.existsSync(path.join(dir, file))) { when = new Date(when.getTime() + 1000); file = `${world}__${stamp(when)}.zip` } // имя уникально: не затираем соседнюю копию
  const out = path.join(dir, file)
  const tmp = path.join(dir, `bk-${rnd()}.part`)
  try { await tar(['--format', 'zip', '-cf', rel(wdir, tmp), '.'], wdir); fs.renameSync(tmp, out) } catch (e) { fs.rmSync(tmp, { force: true }); throw e }
  prune(root, id, world, keep)
  return file
}

function prune(root: string, id: string, world: string, keep: number): void {
  for (const b of backups(root, id).filter(x => x.world === world).slice(keep)) fs.rmSync(path.join(backupsDir(root, id), b.file), { force: true })
}

/** Восстановление: сначала копия текущего состояния (страховка), затем замена мира содержимым архива. */
export async function restore(root: string, id: string, file: string): Promise<string> {
  safe(file)
  const b = backups(root, id).find(x => x.file === file)
  if (!b) throw new Error('Копия не найдена')
  const world = b.world
  const wdir = path.join(savesDir(root, id), world)
  const bdir = backupsDir(root, id)
  if (fs.existsSync(path.join(wdir, 'level.dat'))) await create(root, id, world, { keep: 10 })
  const tmpZip = path.join(bdir, `rs-${rnd()}.zip`)
  const stage = path.join(bdir, `.restore-${rnd()}`)
  fs.copyFileSync(path.join(bdir, file), tmpZip)
  fs.mkdirSync(stage, { recursive: true })
  try {
    await tar(['-xf', rel(stage, tmpZip)], stage)
    if (!fs.existsSync(path.join(stage, 'level.dat'))) throw new Error('Архив повреждён: нет level.dat')
    fs.rmSync(wdir, { recursive: true, force: true })
    fs.mkdirSync(savesDir(root, id), { recursive: true })
    fs.renameSync(stage, wdir)
  } finally { fs.rmSync(tmpZip, { force: true }); fs.rmSync(stage, { recursive: true, force: true }) }
  return world
}

export function removeBackup(root: string, id: string, file: string): boolean {
  safe(file)
  fs.rmSync(path.join(backupsDir(root, id), file), { force: true })
  return true
}

/** Автокопия: только миры, изменившиеся с последней копии. */
export async function autoBackup(root: string, id: string, keep = 5): Promise<string[]> {
  const have = backups(root, id)
  const made: string[] = []
  for (const w of worlds(root, id)) {
    const last = have.find(b => b.world === w.name)
    if (!last || w.modified > last.time) { try { made.push(await create(root, id, w.name, { keep })) } catch { /* повреждённый мир пропускаем */ } }
  }
  return made
}
