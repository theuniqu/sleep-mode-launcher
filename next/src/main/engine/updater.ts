// Автообновление через GitHub Releases: быстрый путь (только app.asar) или полный установщик.
import { fetchJson } from './net'

export interface UpdateAsset { name: string; url: string; size: number; sha256: string | null; kind: 'asar' | 'exe' }
export interface UpdateCheck { available: boolean; version: string; notes: string; asset: UpdateAsset | null }

interface GithubAsset { name: string; browser_download_url: string; size: number; digest?: string }
interface GithubRelease { tag_name?: string; body?: string; assets?: GithubAsset[] }

/** Сравнение версий вида 1.2.3 (префикс v допускается): 1, 0 или -1. */
export function compareVersions(a: string, b: string): 1 | 0 | -1 {
  const parse = (v: string) => v.replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0)
  const pa = parse(a); const pb = parse(b)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d) return d > 0 ? 1 : -1
  }
  return 0
}

const toAsset = (a: GithubAsset | undefined, kind: UpdateAsset['kind']): UpdateAsset | null =>
  a ? { name: a.name, url: a.browser_download_url, size: a.size, sha256: (a.digest ?? '').replace(/^sha256:/, '') || null, kind } : null

/** Выбор файла обновления из списка файлов релиза. */
export function pickAsset(assets: GithubAsset[], electronVersion: string): UpdateAsset | null {
  const patch = assets.find(x => { const m = /^app-[\d.]+-electron([\d.]+)\.asar$/i.exec(x.name); return m !== null && m[1] === electronVersion })
  if (patch) return toAsset(patch, 'asar')
  return toAsset(assets.find(x => /setup.*\.exe$/i.test(x.name)), 'exe')
}

export async function check(repo: string, current: string, electronVersion: string, signal?: AbortSignal): Promise<UpdateCheck> {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('Укажите репозиторий в формате владелец/имя')
  const rel = await fetchJson<GithubRelease>(`https://api.github.com/repos/${repo}/releases/latest`, { signal })
  const version = String(rel.tag_name ?? '').replace(/^v/i, '')
  if (!version) throw new Error('В релизе нет тега версии')
  return { available: compareVersions(version, current) > 0, version, notes: String(rel.body ?? '').slice(0, 800), asset: pickAsset(rel.assets ?? [], electronVersion) }
}
