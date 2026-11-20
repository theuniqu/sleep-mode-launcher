// Сборки: установка .mrpack (Modrinth) и .zip CurseForge, экспорт в .mrpack.
import fs from 'node:fs'
import path from 'node:path'
import AdmZip from 'adm-zip'
import type { Loader } from '@shared/ipc'
import { downloadFile, hashFile, UA } from './net'
import { Tracker, type ProgressEmit } from './progress'
import * as mr from './modrinth'
import * as loaders from './loaders'

const HOSTS = /^https:\/\/(cdn\.modrinth\.com|github\.com|raw\.githubusercontent\.com|gitlab\.com)\//
const CF_CDN = /^https:\/\/(edge|mediafilez)\.forgecdn\.net\//
const LOADER_DEPS: Record<string, Loader> = { 'fabric-loader': 'fabric', 'quilt-loader': 'quilt', forge: 'forge', neoforge: 'neoforge' }

/** Безопасный путь внутри каталога сборки (защита от ../ и абсолютных путей). */
export function inside(base: string, rel: string): string {
  const baseAbs = path.resolve(base)
  const p = path.resolve(baseAbs, rel)
  if (path.isAbsolute(rel) || /^[a-zA-Z]:/.test(rel) || (p !== baseAbs && !p.startsWith(baseAbs + path.sep))) throw new Error('Недопустимый путь в сборке: ' + rel)
  return p
}

const aborted = (signal?: AbortSignal) => { if (signal?.aborted) throw Object.assign(new Error('Отменено'), { name: 'AbortError' }) }

export interface PackInfo { kind: 'mrpack' | 'curseforge'; name: string; version: string; mc: string; loader: Loader; loaderVersion: string | null; fileCount: number }
export interface ApplyResult { files: number; overrides: number; failed: string[] }
export interface ApplyOptions { signal?: AbortSignal; onProgress?: ProgressEmit }

/* ---------------- Modrinth (.mrpack) ---------------- */
interface MrIndexFile { path: string; hashes?: { sha1?: string }; downloads?: string[]; fileSize?: number; env?: { client?: string } }
interface MrIndex { name?: string; versionId?: string; files?: MrIndexFile[]; dependencies?: Record<string, string> }
export interface MrPack { zip: AdmZip; index: MrIndex; mc: string; loader: Loader; loaderVersion: string | null }

export function readMrIndex(file: string): MrPack {
  const zip = new AdmZip(file)
  const e = zip.getEntry('modrinth.index.json')
  if (!e) throw new Error('В архиве нет modrinth.index.json')
  const index = JSON.parse(e.getData().toString('utf8')) as MrIndex
  const deps = index.dependencies ?? {}
  const mc = deps['minecraft']
  if (!mc) throw new Error('В сборке не указана версия Minecraft')
  let loader: Loader = 'vanilla'
  let loaderVersion: string | null = null
  for (const [k, l] of Object.entries(LOADER_DEPS)) if (deps[k]) { loader = l; loaderVersion = deps[k]! }
  return { zip, index, mc, loader, loaderVersion }
}

/** Находит версию сборки на Modrinth и скачивает .mrpack. */
export async function fetchMrPack(root: string, projectId: string, signal?: AbortSignal): Promise<string> {
  const vers = await mr.versions(projectId, {}, signal)
  const v = vers.find(x => x.version_type === 'release') ?? vers[0]
  if (!v) throw new Error('У сборки нет версий')
  const f = v.files.find(x => x.primary) ?? v.files[0]!
  if (!/\.mrpack$/i.test(f.filename)) throw new Error('Файл сборки не в формате .mrpack')
  if (!/^https:\/\/cdn\.modrinth\.com\//.test(f.url)) throw new Error('Недоверенный источник сборки')
  const file = path.join(root, 'cache', 'packs', f.filename)
  await downloadFile(f.url, file, { sha1: f.hashes.sha1, signal })
  return file
}

function extractOverrides(zip: AdmZip, instDir: string, prefixRe: RegExp, group: number): number {
  let n = 0
  for (const e of zip.getEntries()) {
    const m = prefixRe.exec(e.entryName)
    if (!m || e.isDirectory) continue
    const dest = inside(instDir, m[group]!)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.writeFileSync(dest, e.getData())
    n++
  }
  return n
}

export async function applyMrPack(pack: MrPack, instDir: string, { signal, onProgress }: ApplyOptions = {}): Promise<ApplyResult> {
  fs.mkdirSync(instDir, { recursive: true })
  const files = (pack.index.files ?? []).filter(f => f.env?.client !== 'unsupported')
  const t = new Tracker(onProgress)
  t.begin('pack', 'Загрузка файлов сборки', 1)
  t.addWork(files.length, files.reduce((s, f) => s + (f.fileSize ?? 0), 0))
  const queue = files.slice()
  const worker = async () => {
    for (let f = queue.shift(); f; f = queue.shift()) {
      aborted(signal)
      const dest = inside(instDir, f.path)
      const url = (f.downloads ?? []).find(u => HOSTS.test(u))
      if (!url) throw new Error('Нет доверенного источника для ' + f.path)
      let have = false
      try { have = fs.existsSync(dest) && fs.statSync(dest).size === f.fileSize } catch { /* файла нет */ }
      if (!have) await downloadFile(url, dest, { sha1: f.hashes?.sha1, signal, onBytes: n => t.bytes(n) }); else t.bytes(f.fileSize ?? 0)
      t.file()
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker))
  return { files: files.length, overrides: extractOverrides(pack.zip, instDir, /^(overrides|client-overrides)\/(.+)$/, 2), failed: [] }
}

/* ---------------- CurseForge (.zip с manifest.json) ---------------- */
interface CfManifest { manifestType?: string; name?: string; version?: string; overrides?: string; minecraft?: { version?: string; modLoaders?: { id: string; primary?: boolean }[] }; files?: { projectID: number; fileID: number; required?: boolean }[] }
export interface CfPack { zip: AdmZip; name: string; version: string; mc: string; loader: Loader; loaderVersion: string | null; files: { projectID: number; fileID: number }[]; overrides: string }

export function isCurseForgePack(file: string): boolean {
  try {
    const e = new AdmZip(file).getEntry('manifest.json')
    if (!e) return false
    const m = JSON.parse(e.getData().toString('utf8')) as CfManifest
    return m.manifestType === 'minecraftModpack' && Boolean(m.minecraft)
  } catch { return false }
}

export function readCfManifest(file: string): CfPack {
  const zip = new AdmZip(file)
  const e = zip.getEntry('manifest.json')
  if (!e) throw new Error('В архиве нет manifest.json')
  const m = JSON.parse(e.getData().toString('utf8')) as CfManifest
  if (m.manifestType !== 'minecraftModpack' || !m.minecraft?.version) throw new Error('Это не сборка CurseForge')
  const loadersList = m.minecraft.modLoaders ?? []
  const primary = loadersList.find(l => l.primary) ?? loadersList[0]
  let loader: Loader = 'vanilla'
  let loaderVersion: string | null = null
  const mm = primary ? /^(forge|neoforge|fabric|quilt)-(.+)$/i.exec(String(primary.id)) : null
  if (mm) { loader = mm[1]!.toLowerCase() as Loader; loaderVersion = mm[2]! }
  return { zip, name: m.name ?? 'CurseForge', version: m.version ?? '', mc: m.minecraft.version, loader, loaderVersion, files: (m.files ?? []).filter(f => f.required !== false), overrides: m.overrides ?? 'overrides' }
}

/** Публичная ссылка скачивания → прямой адрес CDN (редирект не выполняем, читаем Location). Ключ API не нужен. */
async function resolveCfDownload(projectID: number, fileID: number, signal?: AbortSignal): Promise<{ url: string; name: string }> {
  const url = `https://www.curseforge.com/api/v1/mods/${Number(projectID)}/files/${Number(fileID)}/download`
  let loc: string | null = null
  for (let a = 0; a < 3 && !loc; a++) {
    const r = await fetch(url, { redirect: 'manual', signal, headers: { 'User-Agent': UA } })
    loc = r.headers.get('location')
    if (!loc && (r.status >= 500 || r.status === 429)) { await new Promise(x => setTimeout(x, 700 * (a + 1))); continue }
    if (!loc) throw new Error(r.status === 404 ? `Файл ${fileID} не найден на CurseForge (проект ${projectID})` : `CurseForge ответил ${r.status} для файла ${fileID}`)
  }
  if (!loc) throw new Error('CurseForge не вернул ссылку на файл')
  const clean = loc.split('?')[0]!
  if (!CF_CDN.test(clean)) throw new Error('Недоверенный адрес скачивания: ' + new URL(clean).host)
  const name = decodeURIComponent(clean.split('/').pop()!)
  if (!/^[^\\/:*?"<>|]+$/.test(name)) throw new Error('Недопустимое имя файла: ' + name)
  return { url: loc, name }
}

export async function applyCfPack(pack: CfPack, instDir: string, { signal, onProgress }: ApplyOptions = {}): Promise<ApplyResult> {
  fs.mkdirSync(instDir, { recursive: true })
  const t = new Tracker(onProgress)
  t.begin('cf', 'Загрузка модов сборки', 1)
  t.addWork(pack.files.length, 0)
  const queue = pack.files.slice()
  const failed: string[] = []
  const worker = async () => {
    for (let f = queue.shift(); f; f = queue.shift()) {
      aborted(signal)
      try {
        const { url, name } = await resolveCfDownload(f.projectID, f.fileID, signal)
        const sub = /\.zip$/i.test(name) ? 'resourcepacks' : 'mods'
        const dest = inside(instDir, `${sub}/${name}`)
        if (!(fs.existsSync(dest) && fs.statSync(dest).size > 0)) await downloadFile(url, dest, { signal, onBytes: n => t.bytes(n) })
      } catch (e) { if ((e as Error).name === 'AbortError') throw e; failed.push(`${f.projectID}/${f.fileID}: ${(e as Error).message}`) }
      t.file()
    }
  }
  await Promise.all(Array.from({ length: 5 }, worker))
  if (failed.length > Math.max(3, pack.files.length * 0.1)) throw new Error(`Не удалось скачать ${failed.length} из ${pack.files.length} файлов. Первая ошибка: ${failed[0]}`)
  const prefix = pack.overrides.replace(/\/+$/, '') + '/'
  let overrides = 0
  for (const e of pack.zip.getEntries()) {
    if (e.isDirectory || !e.entryName.startsWith(prefix)) continue
    const dest = inside(instDir, e.entryName.slice(prefix.length))
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.writeFileSync(dest, e.getData())
    overrides++
  }
  return { files: pack.files.length - failed.length, overrides, failed }
}

/** Что за файл: .mrpack или CurseForge .zip. */
export function inspectPack(file: string): { kind: 'mrpack'; pack: MrPack } | { kind: 'curseforge'; pack: CfPack } {
  if (isCurseForgePack(file)) return { kind: 'curseforge', pack: readCfManifest(file) }
  return { kind: 'mrpack', pack: readMrIndex(file) }
}

/* ---------------- экспорт в .mrpack ---------------- */
const LOADER_KEY: Record<string, string> = { fabric: 'fabric-loader', quilt: 'quilt-loader', forge: 'forge', neoforge: 'neoforge' }
const MAX_OVERRIDES = 400 * 1048576

function walk(dir: string, base = dir, out: { abs: string; rel: string; size: number }[] = []): typeof out {
  if (!fs.existsSync(dir)) return out
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, base, out); else out.push({ abs: p, rel: path.relative(base, p).split(path.sep).join('/'), size: fs.statSync(p).size })
  }
  return out
}

export interface ExportOptions { name?: string; version?: string; summary?: string; includeConfig?: boolean; includeResources?: boolean }
export interface ExportResult { linked: number; inArchive: number; config: number; size: number }
interface ExportInstance { id: string; name: string; mc: string; loader: Loader; loaderVersion?: string }

/** Версия загрузчика: закреплённая в сборке, затем установленная (метка), затем последняя стабильная. */
async function loaderVersionOf(root: string, inst: ExportInstance): Promise<string | null> {
  if (inst.loader === 'vanilla') return null
  if (inst.loaderVersion) return inst.loaderVersion
  try {
    const m = JSON.parse(fs.readFileSync(path.join(root, 'cache', 'installed', `${inst.loader}-${inst.mc}.json`), 'utf8')) as { loaderVersion?: string }
    if (m.loaderVersion) return m.loaderVersion
  } catch { /* метки нет */ }
  const list = await loaders.versionsFor(inst.loader, inst.mc)
  return (list.find(x => x.stable) ?? list[0])?.version ?? null
}

/** Моды, ресурс-паки и шейдеры, найденные на Modrinth, идут ссылками; остальное и config — в архив. Личные данные не включаются. */
export async function exportMrPack(root: string, inst: ExportInstance, opts: ExportOptions, outFile: string, signal?: AbortSignal): Promise<ExportResult> {
  const idir = path.join(root, 'instances', inst.id)
  if (!fs.existsSync(idir)) throw new Error('У сборки ещё нет файлов — сначала запустите игру или установите моды')
  const candidates: { sub: string; name: string; abs: string; sha1: string }[] = []
  const add = async (sub: string, ext: RegExp) => {
    const d = path.join(idir, sub)
    if (!fs.existsSync(d)) return
    for (const f of fs.readdirSync(d)) if (ext.test(f) && fs.statSync(path.join(d, f)).isFile()) candidates.push({ sub, name: f, abs: path.join(d, f), sha1: await hashFile(path.join(d, f), 'sha1') })
  }
  await add('mods', /\.jar$/i)
  if (opts.includeResources) { await add('resourcepacks', /\.zip$/i); await add('shaderpacks', /\.zip$/i) }

  const known = candidates.length ? await mr.filesBySha1(candidates.map(c => c.sha1), signal) : {}
  const files: unknown[] = []
  const zip = new AdmZip()
  let overridesSize = 0
  let inOverrides = 0
  for (const c of candidates) {
    const k = known[c.sha1]
    if (k) files.push({ path: `${c.sub}/${c.name}`, hashes: { sha1: c.sha1, sha512: k.sha512 }, env: { client: 'required', server: c.sub === 'mods' ? 'required' : 'unsupported' }, downloads: [k.url], fileSize: k.size })
    else { overridesSize += fs.statSync(c.abs).size; inOverrides++; zip.addLocalFile(c.abs, `overrides/${c.sub}`) }
  }
  let configFiles = 0
  if (opts.includeConfig) {
    for (const f of walk(path.join(idir, 'config'))) {
      if (f.size > 8 * 1048576) continue
      overridesSize += f.size; configFiles++
      const dir = path.posix.dirname(f.rel)
      zip.addLocalFile(f.abs, `overrides/config${dir === '.' ? '' : '/' + dir}`)
    }
  }
  if (overridesSize > MAX_OVERRIDES) throw new Error(`Файлы, которых нет на Modrinth, весят ${(overridesSize / 1048576).toFixed(0)} МБ (предел 400 МБ). Снимите «ресурс-паки и шейдеры» или уберите лишнее.`)

  const dependencies: Record<string, string> = { minecraft: inst.mc }
  if (inst.loader !== 'vanilla') {
    const lv = await loaderVersionOf(root, inst)
    if (!lv) throw new Error('Не удалось определить версию загрузчика')
    dependencies[LOADER_KEY[inst.loader]!] = lv
  }
  const index = { formatVersion: 1, game: 'minecraft', versionId: String(opts.version ?? '1.0.0'), name: String(opts.name ?? inst.name), summary: String(opts.summary ?? '').slice(0, 300), files, dependencies }
  zip.addFile('modrinth.index.json', Buffer.from(JSON.stringify(index, null, 2), 'utf8'))
  const tmp = outFile + '.part'
  zip.writeZip(tmp)
  fs.renameSync(tmp, outFile)
  return { linked: files.length, inArchive: inOverrides, config: configFiles, size: fs.statSync(outFile).size }
}
