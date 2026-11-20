// Modrinth API v2 (без ключа).
import { fetchJson, HttpError, UA } from './net'
import type { ModInfo, ProjectType, SearchHit, SearchQuery, SearchResult, SearchSort, ModUpdate } from '@shared/ipc'

const MR = 'https://api.modrinth.com/v2'
const enc = encodeURIComponent
const J = (o: unknown) => enc(JSON.stringify(o))

export type { ProjectType, SearchSort, SearchQuery, SearchHit, SearchResult }

interface RawHit {
  project_id: string; slug: string; title: string; description: string; author: string; icon_url: string | null
  downloads: number; follows: number; display_categories?: string[]; versions?: string[]; date_modified: string
}
interface RawFile { filename: string; url: string; size: number; primary?: boolean; hashes: { sha1: string; sha512?: string } }
interface RawDependency { project_id: string | null; version_id: string | null; dependency_type: string }
export interface RawVersion {
  id: string; project_id: string; name: string; version_number: string; version_type: string
  files: RawFile[]; dependencies?: RawDependency[]
}

async function post<T>(url: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const r = await fetch(url, { method: 'POST', signal, headers: { 'User-Agent': UA, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (!r.ok) throw new HttpError(r.status, url)
  return (await r.json()) as T
}

export async function search(q: SearchQuery, signal?: AbortSignal): Promise<SearchResult> {
  const { query = '', loader, mc, category, sort = 'relevance', offset = 0, limit = 20, type = 'mod' } = q
  const facets: string[][] = [[`project_type:${type}`]]
  if (loader && loader !== 'vanilla' && type === 'mod') facets.push([`categories:${loader}`])
  if (mc) facets.push([`versions:${mc}`])
  if (category) facets.push([`categories:${category}`])
  const r = await fetchJson<{ total_hits: number; hits: RawHit[] }>(`${MR}/search?query=${enc(query)}&facets=${J(facets)}&index=${sort}&offset=${offset}&limit=${limit}`, { signal })
  return {
    total: r.total_hits,
    hits: r.hits.map(h => ({ source: 'modrinth' as const, id: h.project_id, slug: h.slug, title: h.title, description: h.description, author: h.author, icon: h.icon_url, downloads: h.downloads, follows: h.follows, categories: h.display_categories ?? [], versions: h.versions ?? [], updated: h.date_modified }))
  }
}

/** Версии проекта под загрузчик и версию Minecraft. */
export function versions(projectId: string, { loader, mc }: { loader?: string; mc?: string }, signal?: AbortSignal): Promise<RawVersion[]> {
  const q: string[] = []
  if (loader && loader !== 'vanilla') q.push(`loaders=${J([loader])}`)
  if (mc) q.push(`game_versions=${J([mc])}`)
  return fetchJson<RawVersion[]>(`${MR}/project/${enc(projectId)}/version${q.length ? '?' + q.join('&') : ''}`, { signal })
}

const primaryFile = (v: RawVersion): RawFile => v.files.find(f => f.primary) ?? v.files[0]!

export interface PlanItem { projectId: string; versionId: string; name: string; version: string; file: string; url: string; sha1: string; size: number; dependency: boolean }

const toItem = (v: RawVersion, f: RawFile, projectId: string, dependency: boolean): PlanItem =>
  ({ projectId, versionId: v.id, name: v.name, version: v.version_number, file: f.filename, url: f.url, sha1: f.hashes.sha1, size: f.size, dependency })

/** Шейдеры и ресурс-паки: один файл .zip под версию игры (без загрузчика и зависимостей). */
export async function planFile(projectId: string, { mc }: { mc?: string }, signal?: AbortSignal): Promise<PlanItem[]> {
  const vs = await versions(projectId, { mc }, signal)
  const isZip = (f: RawFile) => /\.zip$/i.test(f.filename)
  const v = vs.find(x => x.version_type === 'release' && x.files.some(isZip)) ?? vs.find(x => x.files.some(isZip))
  if (!v) throw new Error(`Нет файла под версию ${mc ?? ''} — попробуйте отключить фильтр «Для выбранной сборки»`)
  const f = v.files.find(x => x.primary && isZip(x)) ?? v.files.find(isZip)!
  return [toItem(v, f, projectId, false)]
}

/** План установки: сам мод + обязательные зависимости (глубина до 3), без повторов и уже стоящих. */
export async function plan(projectId: string, { loader, mc }: { loader?: string; mc?: string }, have: Set<string> = new Set(), signal?: AbortSignal): Promise<PlanItem[]> {
  const out: PlanItem[] = []
  const walk = async (pid: string, versionId: string | null, depth: number): Promise<void> => {
    if (have.has(pid) || depth > 3) return
    have.add(pid)
    let v: RawVersion | undefined
    if (versionId) v = await fetchJson<RawVersion>(`${MR}/version/${enc(versionId)}`, { signal })
    else { const vs = await versions(pid, { loader, mc }, signal); v = vs.find(x => x.version_type === 'release') ?? vs[0] }
    if (!v) { if (depth === 0) throw new Error(`Нет версии под ${loader ?? ''} ${mc ?? ''}`.trim()); return }
    out.push(toItem(v, primaryFile(v), pid, depth > 0))
    for (const d of v.dependencies ?? []) if (d.dependency_type === 'required' && d.project_id) await walk(d.project_id, d.version_id, depth + 1)
  }
  await walk(projectId, null, 0)
  return out
}

export type Identified = ModInfo

/** По sha1 jar-файлов: что это за моды (названия и иконки). */
export async function identify(hashes: string[], signal?: AbortSignal): Promise<Record<string, Identified>> {
  if (!hashes.length) return {}
  const vers = await post<Record<string, RawVersion>>(`${MR}/version_files`, { hashes, algorithm: 'sha1' }, signal)
  const ids = [...new Set(Object.values(vers).map(v => v.project_id))]
  const projects = ids.length ? await fetchJson<{ id: string; title: string; icon_url: string | null; slug: string }[]>(`${MR}/projects?ids=${J(ids)}`, { signal }) : []
  const byId = new Map(projects.map(p => [p.id, p]))
  const out: Record<string, Identified> = {}
  for (const [h, v] of Object.entries(vers)) { const p = byId.get(v.project_id); out[h] = { projectId: v.project_id, versionId: v.id, title: p?.title, icon: p?.icon_url, version: v.version_number, slug: p?.slug } }
  return out
}

/** Для экспорта: по sha1 локальных файлов — прямая ссылка Modrinth, sha512 и размер (только найденные). */
export async function filesBySha1(hashes: string[], signal?: AbortSignal): Promise<Record<string, { url: string; sha512: string; size: number; filename: string }>> {
  const out: Record<string, { url: string; sha512: string; size: number; filename: string }> = {}
  for (let i = 0; i < hashes.length; i += 100) {
    const r = await post<Record<string, RawVersion>>(`${MR}/version_files`, { hashes: hashes.slice(i, i + 100), algorithm: 'sha1' }, signal)
    for (const [h, v] of Object.entries(r)) {
      const f = v.files.find(x => x.hashes.sha1 === h)
      if (f?.hashes.sha512 && /^https:\/\/cdn\.modrinth\.com\//.test(f.url)) out[h] = { url: f.url, sha512: f.hashes.sha512, size: f.size, filename: f.filename }
    }
  }
  return out
}

export type UpdateInfo = ModUpdate

/** Есть ли новее: {sha1 → новая версия} только для тех, где обновление есть. */
export async function updates(hashes: string[], { loader, mc }: { loader?: string; mc?: string }, signal?: AbortSignal): Promise<Record<string, UpdateInfo>> {
  if (!hashes.length) return {}
  const body: Record<string, unknown> = { hashes, algorithm: 'sha1' }
  if (loader && loader !== 'vanilla') body['loaders'] = [loader]
  if (mc) body['game_versions'] = [mc]
  const r = await post<Record<string, RawVersion>>(`${MR}/version_files/update`, body, signal)
  const out: Record<string, UpdateInfo> = {}
  for (const [h, v] of Object.entries(r)) {
    const f = primaryFile(v)
    if (f.hashes.sha1 !== h) out[h] = { versionId: v.id, version: v.version_number, file: f.filename, url: f.url, sha1: f.hashes.sha1, size: f.size, projectId: v.project_id }
  }
  return out
}
