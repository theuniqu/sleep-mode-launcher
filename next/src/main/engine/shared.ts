// Общий склад файлов между сборками: одинаковые моды, ресурс-паки и шейдеры хранятся на диске один раз.
// Делается жёсткими ссылками NTFS: у каждой сборки остаётся свой файл на своём месте, но данные общие.
// Файлы не меняются «на месте» (загрузка идёт во временный файл и переименовывается), поэтому общие данные безопасны.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

const SUBS = ['mods', 'resourcepacks', 'shaderpacks']
const SHAREABLE = /\.(jar|zip)(\.disabled)?$/i
const MIN_SIZE = 16 * 1024

export interface ShareScan { files: number; duplicates: number; saveable: number; alreadyShared: number }
export interface ShareResult { linked: number; saved: number; failed: number }

interface Entry { file: string; size: number; ino: bigint; dev: bigint }

function collect(root: string): Entry[] {
  const out: Entry[] = []
  const base = path.join(root, 'instances')
  let insts: string[] = []
  try { insts = fs.readdirSync(base) } catch { return out }
  for (const i of insts) for (const s of SUBS) {
    const dir = path.join(base, i, s)
    let names: fs.Dirent[] = []
    try { names = fs.readdirSync(dir, { withFileTypes: true }) } catch { continue }
    for (const e of names) {
      if (!e.isFile() || !SHAREABLE.test(e.name)) continue
      const file = path.join(dir, e.name)
      try { const st = fs.statSync(file, { bigint: true }); if (st.size >= BigInt(MIN_SIZE)) out.push({ file, size: Number(st.size), ino: st.ino, dev: st.dev }) } catch { /* исчез */ }
    }
  }
  return out
}

const sha1 = (file: string): Promise<string> => new Promise((res, rej) => {
  const h = crypto.createHash('sha1')
  fs.createReadStream(file).on('data', d => h.update(d)).on('end', () => res(h.digest('hex'))).on('error', rej)
})

/** Группы одинаковых файлов (одинаковый размер и sha1); к хэшу идём только когда размер совпал. */
async function groups(root: string): Promise<{ all: Entry[]; groups: Entry[][] }> {
  const all = collect(root)
  const bySize = new Map<number, Entry[]>()
  for (const e of all) { const l = bySize.get(e.size); if (l) l.push(e); else bySize.set(e.size, [e]) }
  const out: Entry[][] = []
  for (const same of bySize.values()) {
    if (same.length < 2) continue
    const byHash = new Map<string, Entry[]>()
    for (const e of same) {
      try { const h = await sha1(e.file); const l = byHash.get(h); if (l) l.push(e); else byHash.set(h, [e]) } catch { /* файл занят */ }
    }
    for (const g of byHash.values()) if (g.length > 1) out.push(g)
  }
  return { all, groups: out }
}

/** Сколько места можно освободить: копии, у которых данные не общие с главным файлом группы. */
export async function scan(root: string): Promise<ShareScan> {
  const { all, groups: gs } = await groups(root)
  let duplicates = 0, saveable = 0, alreadyShared = 0
  for (const g of gs) {
    const master = g[0]!
    for (const e of g.slice(1)) {
      duplicates++
      if (e.ino === master.ino && e.dev === master.dev) alreadyShared += e.size
      else saveable += e.size
    }
  }
  return { files: all.length, duplicates, saveable, alreadyShared }
}

/** Заменяет повторы жёсткими ссылками на главный файл группы. Замена атомарная: сначала ссылка во временное имя, потом переименование. */
export async function share(root: string): Promise<ShareResult> {
  const { groups: gs } = await groups(root)
  const r: ShareResult = { linked: 0, saved: 0, failed: 0 }
  for (const g of gs) {
    const master = g[0]!
    for (const e of g.slice(1)) {
      if (e.ino === master.ino && e.dev === master.dev) continue
      const tmp = `${e.file}.${process.pid}.sml-link`
      try {
        fs.linkSync(master.file, tmp)
        fs.renameSync(tmp, e.file)
        r.linked++; r.saved += e.size
      } catch { r.failed++; try { fs.rmSync(tmp, { force: true }) } catch { /* нечего чистить */ } }
      await new Promise(res => setImmediate(res))
    }
  }
  return r
}

/** Копирует файл ссылкой, а если диск не позволяет (другой том, не NTFS) — обычной копией. */
export function linkOrCopy(from: string, to: string): void {
  try { fs.linkSync(from, to) } catch { fs.copyFileSync(from, to) }
}

/** Копия папки сборки: моды, ресурс-паки и шейдеры (файлы .jar/.zip) — ссылками, остальное обычным копированием. */
export function cloneInstanceDir(from: string, to: string): void {
  const skip = /[\\/](logs|crash-reports|screenshots)([\\/]|$)/
  const linkable = (p: string) => SUBS.some(s => p.includes(`${path.sep}${s}${path.sep}`)) && SHAREABLE.test(p)
  const walk = (src: string, dst: string): void => {
    fs.mkdirSync(dst, { recursive: true })
    for (const e of fs.readdirSync(src, { withFileTypes: true })) {
      const s = path.join(src, e.name), d = path.join(dst, e.name)
      if (skip.test(s)) continue
      if (e.isDirectory()) walk(s, d)
      else if (e.isFile()) { if (linkable(s)) linkOrCopy(s, d); else fs.copyFileSync(s, d) }
    }
  }
  walk(from, to)
}
