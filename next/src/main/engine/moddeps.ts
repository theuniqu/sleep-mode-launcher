// Зависимости установленных модов: что каждому нужно по данным Modrinth и стоит ли оно в сборке.
import type { ModDep } from '@shared/ipc'
import { fetchJson } from './net'
import * as mods from './mods'

const MR = 'https://api.modrinth.com/v2'
const J = (o: unknown) => encodeURIComponent(JSON.stringify(o))
const chunk = <T,>(a: T[], n: number): T[][] => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n))

interface RawV { id: string; project_id: string; dependencies?: { project_id: string | null; dependency_type: string }[] }

/** file → список обязательных зависимостей. Моды без данных Modrinth пропускаются. */
export async function deps(root: string, instId: string, signal?: AbortSignal): Promise<Record<string, ModDep[]>> {
  const rows = await mods.list(root, instId, { signal })
  const enabled = new Set(rows.filter(r => r.enabled && r.info).map(r => r.info!.projectId))
  const byVersion = new Map(rows.filter(r => r.info).map(r => [r.info!.versionId, r.file]))
  const vs: RawV[] = []
  for (const ids of chunk([...byVersion.keys()], 80)) vs.push(...await fetchJson<RawV[]>(`${MR}/versions?ids=${J(ids)}`, { signal }))
  const need = new Set<string>()
  for (const v of vs) for (const d of v.dependencies ?? []) if (d.dependency_type === 'required' && d.project_id) need.add(d.project_id)
  const titles = new Map<string, string>()
  for (const ids of chunk([...need], 80)) for (const p of await fetchJson<{ id: string; title: string }[]>(`${MR}/projects?ids=${J(ids)}`, { signal })) titles.set(p.id, p.title)
  const out: Record<string, ModDep[]> = {}
  for (const v of vs) {
    const file = byVersion.get(v.id)
    const list = (v.dependencies ?? []).filter(d => d.dependency_type === 'required' && d.project_id).map(d => ({ projectId: d.project_id!, title: titles.get(d.project_id!) ?? d.project_id!, installed: enabled.has(d.project_id!) }))
    if (file && list.length) out[file] = list
  }
  return out
}
