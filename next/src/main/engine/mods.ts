// Моды сборки: список, включение/отключение (.jar ↔ .jar.disabled), установка, удаление, обновления.
import fs from 'node:fs'
import path from 'node:path'
import { downloadFile, hashFile } from './net'
import { Tracker, type ProgressEmit } from './progress'
import * as mr from './modrinth'
import type { ModRow } from '@shared/ipc'

export const modsDir = (root: string, instId: string) => path.join(root, 'instances', instId, 'mods')

const SAFE_JAR = /^[^\\/:*?"<>|]+\.jar(\.disabled)?$/i
const SAFE_NAME = /^[^\\/:*?"<>|]+$/
const safeJar = (n: string): string => { if (!SAFE_JAR.test(n)) throw new Error('Недопустимое имя файла'); return n }

export type { ModRow }
interface CacheEntry { sha1: string; info?: mr.Identified | null }

export async function list(root: string, instId: string, { identify = true, signal }: { identify?: boolean; signal?: AbortSignal } = {}): Promise<ModRow[]> {
  const dir = modsDir(root, instId)
  if (!fs.existsSync(dir)) return []
  const files = fs.readdirSync(dir).filter(n => /\.jar(\.disabled)?$/i.test(n))
  const cacheFile = path.join(root, 'instances', instId, '.sml-mods.json')
  let cache: Record<string, CacheEntry> = {}
  try { cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8')) as typeof cache } catch { /* кэша ещё нет */ }
  const rows: { file: string; enabled: boolean; size: number; sha1: string; key: string }[] = []
  for (const f of files) {
    const st = fs.statSync(path.join(dir, f))
    const key = `${f}:${st.size}:${Math.floor(st.mtimeMs)}`
    if (!cache[key]?.sha1) cache[key] = { sha1: await hashFile(path.join(dir, f), 'sha1') }
    rows.push({ file: f, enabled: !f.endsWith('.disabled'), size: st.size, sha1: cache[key]!.sha1, key })
  }
  if (identify) {
    const unknown = rows.filter(r => !('info' in cache[r.key]!))
    if (unknown.length) {
      try {
        const info = await mr.identify([...new Set(unknown.map(r => r.sha1))], signal)
        for (const r of unknown) cache[r.key]!.info = info[r.sha1] ?? null
      } catch { /* нет сети — покажем имена файлов */ }
    }
  }
  fs.mkdirSync(path.dirname(cacheFile), { recursive: true })
  const alive = new Set(rows.map(r => r.key))
  for (const k of Object.keys(cache)) if (!alive.has(k)) delete cache[k]
  fs.writeFileSync(cacheFile, JSON.stringify(cache))
  return rows.map(r => ({ file: r.file, enabled: r.enabled, size: r.size, sha1: r.sha1, info: cache[r.key]?.info ?? null }))
}

export function toggle(root: string, instId: string, file: string): string {
  safeJar(file)
  const from = path.join(modsDir(root, instId), file)
  const to = file.endsWith('.disabled') ? from.slice(0, -'.disabled'.length) : from + '.disabled'
  fs.renameSync(from, to)
  return path.basename(to)
}

export function remove(root: string, instId: string, file: string): boolean {
  safeJar(file)
  fs.rmSync(path.join(modsDir(root, instId), file), { force: true })
  return true
}

export interface InstallOptions { signal?: AbortSignal; onProgress?: ProgressEmit; sub?: string; ext?: RegExp }
type Downloadable = Pick<mr.PlanItem, 'file' | 'url' | 'sha1' | 'size'>

/** Скачивает план с проверкой sha1; sub — подпапка сборки, ext — допустимое расширение. */
export async function installPlan(root: string, instId: string, plan: Downloadable[], { signal, onProgress, sub = 'mods', ext = /\.jar$/i }: InstallOptions = {}): Promise<string[]> {
  const dir = path.join(root, 'instances', instId, sub)
  fs.mkdirSync(dir, { recursive: true })
  const t = new Tracker(onProgress)
  t.begin('mods', 'Установка', 1)
  t.addWork(plan.length, plan.reduce((s, x) => s + x.size, 0))
  const done: string[] = []
  for (const p of plan) {
    if (!SAFE_NAME.test(p.file) || !ext.test(p.file)) throw new Error('Недопустимое имя файла: ' + p.file)
    if (!/^https:\/\/cdn\.modrinth\.com\//.test(p.url)) throw new Error('Недоверенный источник файла: ' + new URL(p.url).host)
    await downloadFile(p.url, path.join(dir, p.file), { sha1: p.sha1, signal, onBytes: n => t.bytes(n) })
    t.file()
    done.push(p.file)
  }
  return done
}

export type ResKind = 'resourcepack' | 'shader'
const RES_DIRS: Record<ResKind, string> = { resourcepack: 'resourcepacks', shader: 'shaderpacks' }

export function listRes(root: string, instId: string, kind: ResKind): { file: string; size: number; dir: boolean }[] {
  const sub = RES_DIRS[kind]
  const dir = path.join(root, 'instances', instId, sub)
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isFile() || e.isDirectory()).map(e => ({ file: e.name, size: e.isFile() ? fs.statSync(path.join(dir, e.name)).size : 0, dir: e.isDirectory() }))
}

export function removeRes(root: string, instId: string, kind: ResKind, file: string): boolean {
  if (!SAFE_NAME.test(file) || file === '..') throw new Error('Недопустимое имя')
  fs.rmSync(path.join(root, 'instances', instId, RES_DIRS[kind], file), { recursive: true, force: true })
  return true
}

export async function checkUpdates(root: string, instId: string, filter: { loader?: string; mc?: string }, signal?: AbortSignal): Promise<Record<string, mr.UpdateInfo>> {
  const rows = (await list(root, instId, { identify: false })).filter(r => r.enabled)
  const upd = await mr.updates(rows.map(r => r.sha1), filter, signal)
  const out: Record<string, mr.UpdateInfo> = {}
  for (const r of rows) { const u = upd[r.sha1]; if (u) out[r.file] = u }
  return out
}

/** Обновление одного мода: качаем новый файл, старый удаляем. */
export async function applyUpdate(root: string, instId: string, file: string, upd: mr.UpdateInfo, signal?: AbortSignal): Promise<string> {
  await installPlan(root, instId, [{ file: upd.file, url: upd.url, sha1: upd.sha1, size: upd.size }], { signal })
  if (upd.file !== file) fs.rmSync(path.join(modsDir(root, instId), safeJar(file)), { force: true })
  return upd.file
}
