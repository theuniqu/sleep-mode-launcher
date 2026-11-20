// Установка Minecraft: клиент, библиотеки, ассеты. Повторный вызов докачивает недостающее или битое.
import fs from 'node:fs'
import path from 'node:path'
import { downloadFile, fileValid } from './net'
import { ensureFiles, type DownloadItem, type Tracker } from './progress'
import type { ResolvedVersion } from './versions'

export const OS_NAME = ({ win32: 'windows', darwin: 'osx', linux: 'linux' } as Record<string, string>)[process.platform] ?? 'linux'

interface Rule { action: 'allow' | 'disallow'; os?: { name?: string; arch?: string }; features?: Record<string, boolean> }
interface Artifact { path: string; url: string; sha1?: string; size?: number }
interface Library {
  name: string
  url?: string
  sha1?: string
  size?: number
  rules?: Rule[]
  natives?: Record<string, string>
  extract?: { exclude?: string[] }
  downloads?: { artifact?: Artifact; classifiers?: Record<string, Artifact> }
}
interface AssetIndexRef { id: string; url: string; sha1: string; size: number }
interface AssetIndex { objects: Record<string, { hash: string; size: number }>; virtual?: boolean; map_to_resources?: boolean }

/** Проверка правил «allow/disallow» из version.json. */
export function ruleOk(rules: Rule[] | undefined, feats: Record<string, boolean> = {}): boolean {
  if (!rules?.length) return true
  let ok = false
  for (const r of rules) {
    let match = true
    if (r.os) {
      if (r.os.name && r.os.name !== OS_NAME) match = false
      if (r.os.arch && (r.os.arch === 'x86') !== (process.arch === 'ia32')) match = false
    }
    if (r.features) for (const k of Object.keys(r.features)) if (Boolean(feats[k]) !== r.features[k]) match = false
    if (match) ok = r.action === 'allow'
  }
  return ok
}

/** g:a:v[:classifier][@ext] → относительный путь в maven-репозитории. */
export function mavenPath(coord: string): string {
  let ext = 'jar'
  let name = coord
  if (name.includes('@')) [name, ext] = name.split('@') as [string, string]
  const [g, a, v, c] = name.split(':') as [string, string, string, string | undefined]
  return `${g.replace(/\./g, '/')}/${a}/${v}/${a}-${v}${c ? '-' + c : ''}.${ext}`
}
const gaKey = (coord: string) => (coord.split('@')[0] ?? '').split(':').filter((_, i) => i !== 2).join(':')

export interface NativeRef { file: string; exclude: string[] }
export interface LibraryPlan { items: DownloadItem[]; cp: string[]; natives: NativeRef[] }

/** Что скачать, что положить в classpath и что распаковать как natives (старые версии). */
export function planLibraries(root: string, vj: ResolvedVersion): LibraryPlan {
  const items: DownloadItem[] = []
  const cp: string[] = []
  const natives: NativeRef[] = []
  const seen = new Set<string>()
  for (const lib of (vj.libraries ?? []) as Library[]) {
    if (!ruleOk(lib.rules)) continue
    const key = gaKey(lib.name)
    const nativeCls = lib.natives?.[OS_NAME]?.replace('${arch}', process.arch === 'ia32' ? '32' : '64')
    if (nativeCls) {
      const c = lib.downloads?.classifiers?.[nativeCls]
      if (c) {
        items.push({ url: c.url, dest: path.join(root, 'libraries', c.path), sha1: c.sha1, size: c.size })
        natives.push({ file: path.join(root, 'libraries', c.path), exclude: lib.extract?.exclude ?? [] })
      }
    }
    let art = lib.downloads?.artifact
    if (!lib.downloads) { // формат Fabric/Quilt: name + url
      const p = mavenPath(lib.name)
      art = { path: p, url: (lib.url ?? 'https://libraries.minecraft.net/').replace(/\/?$/, '/') + p, sha1: lib.sha1, size: lib.size }
    }
    if (!art?.url) continue
    items.push({ url: art.url, dest: path.join(root, 'libraries', art.path), sha1: art.sha1, size: art.size })
    if (!seen.has(key)) { seen.add(key); cp.push(path.join(root, 'libraries', art.path)) } // у повторов побеждает первый (профиль загрузчика)
  }
  return { items, cp, natives }
}

async function installAssets(root: string, vj: ResolvedVersion, tracker: Tracker, opts: { signal?: AbortSignal; verify: boolean }): Promise<void> {
  const ai = vj.assetIndex as AssetIndexRef | undefined
  if (!ai) return
  const idxFile = path.join(root, 'assets', 'indexes', ai.id + '.json')
  if (!(await fileValid(idxFile, ai, true))) await downloadFile(ai.url, idxFile, { sha1: ai.sha1, signal: opts.signal })
  const idx = JSON.parse(fs.readFileSync(idxFile, 'utf8')) as AssetIndex
  const objs = Object.entries(idx.objects)
  const items: DownloadItem[] = objs.map(([, o]) => ({ url: `https://resources.download.minecraft.net/${o.hash.slice(0, 2)}/${o.hash}`, dest: path.join(root, 'assets', 'objects', o.hash.slice(0, 2), o.hash), sha1: o.hash, size: o.size }))
  await ensureFiles(items, tracker, { signal: opts.signal, verify: opts.verify, concurrency: 16 })
  // Старые версии (до 1.7) читают ассеты по обычным путям.
  if (idx.virtual && !idx.map_to_resources) {
    const base = path.join(root, 'assets', 'virtual', ai.id)
    for (const [name, o] of objs) {
      const src = path.join(root, 'assets', 'objects', o.hash.slice(0, 2), o.hash)
      const dst = path.join(base, name)
      if (!fs.existsSync(dst)) { fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(src, dst) }
    }
  }
}

export interface InstallResult extends LibraryPlan { clientJar: string }

export async function installGame(root: string, vj: ResolvedVersion, tracker: Tracker, { signal, verify = false, weights = { client: 0.3, assets: 0.5 } }: { signal?: AbortSignal; verify?: boolean; weights?: { client: number; assets: number } } = {}): Promise<InstallResult> {
  const plan = planLibraries(root, vj)
  tracker.begin('files', 'Загрузка клиента и библиотек', weights.client)
  const client = (vj.downloads as { client?: { url: string; sha1: string; size: number } } | undefined)?.client
  const clientJar = path.join(root, 'versions', vj._base, vj._base + '.jar')
  const items = [...plan.items]
  if (client) items.push({ url: client.url, dest: clientJar, sha1: client.sha1, size: client.size })
  await ensureFiles(items, tracker, { signal, verify })
  tracker.begin('assets', 'Загрузка ресурсов', weights.assets)
  await installAssets(root, vj, tracker, { signal, verify })
  return { ...plan, clientJar }
}
