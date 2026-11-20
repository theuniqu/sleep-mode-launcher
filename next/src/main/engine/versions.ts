// Каталог версий Mojang: кэш, офлайн-режим, разбор version.json с наследованием (Fabric/Quilt/Forge).
import fs from 'node:fs'
import path from 'node:path'
import { fetchJson, downloadFile, fileValid } from './net'
import type { VersionEntry, VersionList } from '@shared/ipc'

const MANIFEST_URL = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json'
const TTL = 60 * 60 * 1000

export interface ManifestVersion extends VersionEntry { url: string; sha1: string }
export interface Manifest { latest: { release: string; snapshot: string }; versions: ManifestVersion[]; cached?: boolean; offline?: boolean }

export interface VersionJson {
  id: string
  inheritsFrom?: string
  libraries?: unknown[]
  arguments?: { game?: unknown[]; jvm?: unknown[] }
  minecraftArguments?: string
  assetIndex?: unknown
  assets?: string
  downloads?: unknown
  javaVersion?: { majorVersion: number }
  mainClass?: string
  [key: string]: unknown
}
export type ResolvedVersion = VersionJson & { _base: string }

interface Opts { force?: boolean; signal?: AbortSignal }
let mem: { t: number; data: Manifest } | null = null

export const versionDir = (root: string, id: string) => path.join(root, 'versions', id)

export async function manifest(root: string, { force = false, signal }: Opts = {}): Promise<Manifest> {
  const cache = path.join(root, 'cache', 'version_manifest_v2.json')
  const readDisk = (): Manifest | null => { try { return JSON.parse(fs.readFileSync(cache, 'utf8')) as Manifest } catch { return null } }
  if (!force && mem && Date.now() - mem.t < TTL) return mem.data
  const disk = readDisk()
  const fresh = disk !== null && Date.now() - fs.statSync(cache).mtimeMs < TTL
  if (!force && disk && fresh) { mem = { t: Date.now(), data: disk }; return { ...disk, cached: true } }
  try {
    const data = await fetchJson<Manifest>(MANIFEST_URL, { signal })
    fs.mkdirSync(path.dirname(cache), { recursive: true })
    fs.writeFileSync(cache, JSON.stringify(data))
    mem = { t: Date.now(), data }
    return data
  } catch (e) {
    if (disk) return { ...disk, cached: true, offline: true }
    throw e
  }
}

/** Список для интерфейса: от новых к старым. */
export async function list(root: string, opts?: Opts): Promise<VersionList> {
  const m = await manifest(root, opts)
  const versions: VersionEntry[] = m.versions.slice()
    .sort((a, b) => b.releaseTime.localeCompare(a.releaseTime))
    .map(({ id, type, releaseTime }) => ({ id, type, releaseTime }))
  return { offline: Boolean(m.offline), latest: m.latest, versions }
}

export async function entry(root: string, id: string, opts?: Opts): Promise<ManifestVersion> {
  const m = await manifest(root, opts)
  const v = m.versions.find(x => x.id === id)
  if (!v) throw new Error(`Версия ${id} не найдена в манифесте Mojang`)
  return v
}

/** Скачивает и проверяет version.json по sha1 из манифеста. */
export async function ensureVersionJson(root: string, id: string, opts: Opts = {}): Promise<VersionJson> {
  const file = path.join(versionDir(root, id), id + '.json')
  let e: ManifestVersion
  try { e = await entry(root, id, opts) } catch (err) {
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8')) as VersionJson
    throw err
  }
  if (!(await fileValid(file, { sha1: e.sha1 }, true))) await downloadFile(e.url, file, { sha1: e.sha1, signal: opts.signal })
  return JSON.parse(fs.readFileSync(file, 'utf8')) as VersionJson
}

/** Сливает профиль загрузчика с родительской версией. Чистая функция — удобно тестировать. */
export function mergeVersions(parent: ResolvedVersion, child: VersionJson): ResolvedVersion {
  const args = (k: 'game' | 'jvm') => [...(parent.arguments?.[k] ?? []), ...(child.arguments?.[k] ?? [])]
  const merged: ResolvedVersion = { ...parent, ...child, libraries: [...(child.libraries ?? []), ...(parent.libraries ?? [])], _base: parent._base }
  if (parent.arguments || child.arguments) merged.arguments = { game: args('game'), jvm: args('jvm') }
  if (!child.minecraftArguments && parent.minecraftArguments) merged.minecraftArguments = parent.minecraftArguments
  for (const k of ['assetIndex', 'assets', 'downloads', 'javaVersion'] as const) if (!child[k]) (merged as Record<string, unknown>)[k] = parent[k]
  return merged
}

/** Версия + родитель (inheritsFrom): итоговый объект готов к установке и запуску. */
export async function resolve(root: string, id: string, opts: Opts = {}): Promise<ResolvedVersion> {
  const file = path.join(versionDir(root, id), id + '.json')
  const isLocalProfile = fs.existsSync(file) && !(await entry(root, id, opts).catch(() => null))
  const vj = isLocalProfile ? (JSON.parse(fs.readFileSync(file, 'utf8')) as VersionJson) : await ensureVersionJson(root, id, opts)
  if (!vj.inheritsFrom) return { ...vj, _base: id }
  return mergeVersions(await resolve(root, vj.inheritsFrom, opts), vj)
}
