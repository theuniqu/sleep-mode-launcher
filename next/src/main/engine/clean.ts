// Очистка: находит данные, не нужные ни одной сборке, считает место и удаляет только выбранное.
// Принцип безопасности: «нужным» считается всё, на что ссылаются сборки и быстрый запуск; остальное — кандидат.
import fs from 'node:fs'
import path from 'node:path'
import type { CleanCategory, CleanItem, CleanScan, Loader } from '@shared/ipc'
import * as versions from './versions'
import * as java from './java'
import { mavenPath } from './install'

export interface CleanTarget { version: string | null; loader: Loader }

const dirSize = (d: string): number => {
  let n = 0
  try { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); n += e.isDirectory() ? dirSize(p) : fs.statSync(p).size } } catch { /* каталог исчез */ }
  return n
}
const markFor = (root: string, loader: string, mc: string): { id?: string } | null => {
  try { return JSON.parse(fs.readFileSync(path.join(root, 'cache', 'installed', `${loader || 'vanilla'}-${mc}.json`), 'utf8')) as { id?: string } } catch { return null }
}

/** Профили загрузчика (versions/<id>/<id>.json с inheritsFrom = версия Minecraft) для данной пары. */
function loaderProfiles(root: string, loader: Loader, mc: string): string[] {
  const re: Partial<Record<Loader, RegExp>> = { fabric: /^fabric-loader-/, quilt: /^quilt-loader-/, forge: /^(?!.*neoforge).*forge/i, neoforge: /neoforge/i }
  const rx = re[loader]
  if (!rx) return []
  const out: string[] = []
  const vdir = path.join(root, 'versions')
  try {
    for (const n of fs.readdirSync(vdir)) {
      if (!rx.test(n)) continue
      try { if ((JSON.parse(fs.readFileSync(path.join(vdir, n, n + '.json'), 'utf8')) as { inheritsFrom?: string }).inheritsFrom === mc) out.push(n) } catch { /* битый профиль */ }
    }
  } catch { /* папки versions нет */ }
  return out
}

interface KeepSet { keepVersions: Set<string>; libs: Set<string>; assetIdx: Set<string>; javaMajors: Set<number>; forgeLike: boolean }

async function keepSet(root: string, targets: CleanTarget[]): Promise<KeepSet> {
  const k: KeepSet = { keepVersions: new Set(), libs: new Set(), assetIdx: new Set(), javaMajors: new Set(), forgeLike: false }
  for (const t of targets) {
    if (!t.version) continue
    const ids = [t.version]
    const m = markFor(root, t.loader, t.version)
    if (m?.id) ids.push(m.id)
    ids.push(...loaderProfiles(root, t.loader, t.version)) // профили загрузчика без метки установки
    for (const id of ids) {
      k.keepVersions.add(id)
      try {
        const vj = await versions.resolve(root, id)
        k.keepVersions.add(vj._base)
        if (vj.inheritsFrom) k.keepVersions.add(vj.inheritsFrom)
        const ai = vj.assetIndex as { id: string } | undefined
        if (ai) k.assetIdx.add(ai.id)
        k.javaMajors.add(java.requiredMajor(vj))
        for (const l of (vj.libraries ?? []) as { name: string; downloads?: { artifact?: { path: string }; classifiers?: Record<string, { path: string }> } }[]) {
          if (l.downloads?.artifact) k.libs.add(l.downloads.artifact.path)
          for (const c of Object.values(l.downloads?.classifiers ?? {})) k.libs.add(c.path)
          if (!l.downloads) k.libs.add(mavenPath(l.name))
        }
      } catch { /* версия не читается — оставляем как есть */ }
    }
    if (t.loader === 'forge' || t.loader === 'neoforge') k.forgeLike = true
  }
  return k
}

export async function scan(root: string, targets: CleanTarget[]): Promise<CleanScan> {
  const k = await keepSet(root, targets)
  const items: CleanItem[] = []
  const add = (cat: CleanCategory, label: string, p: string, size: number) => items.push({ cat, label, path: path.relative(root, p).split(path.sep).join('/'), size })
  // версии
  const vdir = path.join(root, 'versions')
  if (fs.existsSync(vdir)) for (const n of fs.readdirSync(vdir)) if (!k.keepVersions.has(n)) add('versions', 'Версия ' + n, path.join(vdir, n), dirSize(path.join(vdir, n)))
  // библиотеки (с защитой файлов, которые создают установщики Forge/NeoForge)
  const ldir = path.join(root, 'libraries')
  const PROT = ['net/minecraftforge/', 'net/neoforged/', 'de/oceanlabs/', 'net/minecraft/']
  const walk = (d: string, rel = '') => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      const r = rel ? rel + '/' + e.name : e.name
      if (e.isDirectory()) walk(p, r)
      else if (!k.libs.has(r) && !(k.forgeLike && PROT.some(x => r.startsWith(x)))) add('libraries', 'Библиотека ' + r, p, fs.statSync(p).size)
    }
  }
  if (fs.existsSync(ldir)) walk(ldir)
  // ресурсы: индексы ненужных версий и объекты, на которые не ссылается ни один оставшийся индекс
  const idir = path.join(root, 'assets', 'indexes')
  const odir = path.join(root, 'assets', 'objects')
  const needHash = new Set<string>()
  if (fs.existsSync(idir)) for (const f of fs.readdirSync(idir)) {
    const id = f.replace(/\.json$/, '')
    if (k.assetIdx.has(id)) { try { for (const o of Object.values((JSON.parse(fs.readFileSync(path.join(idir, f), 'utf8')) as { objects: Record<string, { hash: string }> }).objects)) needHash.add(o.hash) } catch { /* битый индекс */ } }
    else add('assets', 'Индекс ресурсов ' + id, path.join(idir, f), fs.statSync(path.join(idir, f)).size)
  }
  if (fs.existsSync(odir) && k.assetIdx.size) for (const sub of fs.readdirSync(odir)) for (const h of fs.readdirSync(path.join(odir, sub))) if (!needHash.has(h)) add('assets', 'Ресурс ' + h.slice(0, 8), path.join(odir, sub, h), fs.statSync(path.join(odir, sub, h)).size)
  // Java
  for (const j of await java.listInstalled(root)) if (j.managed && !k.javaMajors.has(j.major) && k.javaMajors.size) add('java', `Java ${j.major} (${j.version})`, path.join(root, 'runtimes', j.id), dirSize(path.join(root, 'runtimes', j.id)))
  // кэш
  for (const sub of ['installers', 'packs']) { const d = path.join(root, 'cache', sub); if (fs.existsSync(d)) add('cache', 'Кэш: ' + sub, d, dirSize(d)) }
  const dl = path.join(root, 'runtimes', '_download')
  if (fs.existsSync(dl)) add('cache', 'Остатки загрузок Java', dl, dirSize(dl))
  const cats: Partial<Record<CleanCategory, { size: number; count: number }>> = {}
  for (const it of items) { const c = (cats[it.cat] ??= { size: 0, count: 0 }); c.size += it.size; c.count++ }
  return { cats, total: items.reduce((s, i) => s + i.size, 0), items }
}

function pruneEmpty(d: string): void {
  try {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (!e.isDirectory()) continue
      const p = path.join(d, e.name)
      pruneEmpty(p)
      if (!fs.readdirSync(p).length) fs.rmdirSync(p)
    }
  } catch { /* уже удалено */ }
}

/** Удаляет только перечисленные категории; пути перепроверяются повторным сканированием (не доверяем клиенту). */
export async function run(root: string, targets: CleanTarget[], categories: CleanCategory[]): Promise<{ freed: number; removed: number }> {
  const s = await scan(root, targets)
  const want = new Set(categories)
  const rootAbs = path.resolve(root) + path.sep
  let freed = 0
  let removed = 0
  for (const it of s.items) {
    if (!want.has(it.cat)) continue
    const abs = path.resolve(root, it.path)
    if (!abs.startsWith(rootAbs)) continue // страховка от выхода за папку данных
    try { fs.rmSync(abs, { recursive: true, force: true }); freed += it.size; removed++ } catch { /* занято */ }
  }
  for (const d of [path.join(root, 'assets', 'objects'), path.join(root, 'libraries')]) pruneEmpty(d)
  return { freed, removed }
}
