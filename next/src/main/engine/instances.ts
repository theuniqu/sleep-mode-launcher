// Сборки: нормализация полей, копирование, удаление файлов, ресурсы (шейдеры, текстуры), профили графики. Без Electron.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { cloneInstanceDir } from './shared'
import type { GfxProfile, Instance, InstanceDraft, Loader, ResEntry } from '@shared/ipc'

export const LOADERS: Loader[] = ['vanilla', 'fabric', 'quilt', 'forge', 'neoforge']
export const COVERS = ['night', 'dawn', 'nether', 'end', 'deep', 'taiga']
export const ICONS = ['cube', 'moon', 'pickaxe', 'sword', 'gem', 'leaf', 'flame', 'bolt', 'star', 'heart', 'mountain', 'compass', 'wave', 'crown', 'rocket', 'tree', 'forest', 'trail', 'houseguide']
const ID_RE = /^[\w-]{1,64}$/
const FILE_RE = /^[^\\/:*?"<>|]+$/

export const validId = (id: string): string => { if (!ID_RE.test(id)) throw new Error('Недопустимый идентификатор'); return id }

/** Приводит черновик сборки к допустимым значениям; поля, которых нет в черновике, берутся из `base`. */
export function normalize(draft: InstanceDraft | Partial<Instance>, base?: Instance): Omit<Instance, 'id' | 'created' | 'lastPlayed' | 'playedMs'> {
  const d = { ...base, ...draft } as Partial<Instance> & { name?: string }
  const name = String(d.name ?? '').trim().slice(0, 40)
  if (!name) throw new Error('Введите название сборки')
  const mc = String(d.mc ?? '').trim().slice(0, 40)
  if (!mc) throw new Error('Выберите версию игры')
  const ram = Number(d.ramMb)
  return {
    name, mc,
    loader: LOADERS.includes(d.loader as Loader) ? (d.loader as Loader) : 'vanilla',
    loaderVersion: d.loaderVersion ? String(d.loaderVersion).slice(0, 40) : undefined,
    icon: ICONS.includes(String(d.icon)) ? String(d.icon) : 'cube',
    cover: COVERS.includes(String(d.cover)) ? String(d.cover) : undefined,
    favorite: Boolean(d.favorite),
    ramMb: Number.isFinite(ram) && ram > 0 ? Math.min(65536, Math.max(512, Math.round(ram))) : undefined,
    javaPath: d.javaPath ? String(d.javaPath).slice(0, 400) : undefined,
    jvmArgs: d.jvmArgs ? String(d.jvmArgs).slice(0, 1000) : undefined,
    gfx: (['low', 'medium', 'max'] as const).includes(d.gfx as GfxProfile) ? d.gfx : undefined,
    notes: d.notes ? String(d.notes).slice(0, 300) : undefined
  }
}

const instDir = (root: string, id: string): string => path.join(root, 'instances', validId(id))

/** Копия сборки: запись и файлы (без логов, отчётов о падениях и скриншотов). */
export function duplicate(root: string, list: Instance[], id: string, now = Date.now(), newId = ''): Instance[] {
  const src = list.find(i => i.id === id)
  if (!src) throw new Error('Сборка не найдена')
  const nid = newId || `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  const copy: Instance = { ...src, id: nid, name: `${src.name} копия`.slice(0, 40), created: now, lastPlayed: null, playedMs: 0, favorite: false }
  const from = instDir(root, id), to = instDir(root, nid)
  if (fs.existsSync(from)) cloneInstanceDir(from, to) // моды и ресурсы — ссылками: копия мгновенная и не занимает места
  return [...list, copy]
}

export function removeFiles(root: string, id: string): void {
  fs.rmSync(instDir(root, id), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}

export const openDir = (root: string, id: string): string => { const d = instDir(root, id); fs.mkdirSync(d, { recursive: true }); return d }

// ---------- шейдеры и текстуры ----------
const RES_DIRS = { shader: 'shaderpacks', resourcepack: 'resourcepacks' } as const
export type ResKind = keyof typeof RES_DIRS

export function listRes(root: string, id: string, kind: ResKind): ResEntry[] {
  const sub = RES_DIRS[kind]
  if (!sub) throw new Error('Неизвестный тип')
  const dir = path.join(instDir(root, id), sub)
  let ents: fs.Dirent[] = []
  try { ents = fs.readdirSync(dir, { withFileTypes: true }) } catch { return [] }
  return ents.filter(e => e.isFile() || e.isDirectory()).map(e => ({ file: e.name, size: e.isFile() ? fs.statSync(path.join(dir, e.name)).size : 0, dir: e.isDirectory() }))
}

export function removeRes(root: string, id: string, kind: ResKind, file: string): void {
  const sub = RES_DIRS[kind]
  if (!sub || !FILE_RE.test(file) || file === '..' || file === '.') throw new Error('Недопустимое имя')
  fs.rmSync(path.join(instDir(root, id), sub, file), { recursive: true, force: true })
}

// ---------- профили графики ----------
export const PROFILES: Record<GfxProfile, Record<string, string | number>> = {
  low: { renderDistance: 6, simulationDistance: 5, graphicsMode: 0, fancyGraphics: 'false', maxFps: 60, particles: 2, entityShadows: 'false', ao: 'false', mipmapLevels: 0, biomeBlendRadius: 0, entityDistanceScaling: '0.5', enableVsync: 'false' },
  medium: { renderDistance: 10, simulationDistance: 8, graphicsMode: 1, fancyGraphics: 'true', maxFps: 120, particles: 1, entityShadows: 'true', ao: 'true', mipmapLevels: 2, biomeBlendRadius: 3, entityDistanceScaling: '1.0', enableVsync: 'false' },
  max: { renderDistance: 20, simulationDistance: 12, graphicsMode: 1, fancyGraphics: 'true', maxFps: 260, particles: 0, entityShadows: 'true', ao: 'true', mipmapLevels: 4, biomeBlendRadius: 7, entityDistanceScaling: '1.5', enableVsync: 'false' }
}

/** Подсказка по железу: ОЗУ и число потоков процессора. */
export function recommend(gb = os.totalmem() / 1073741824, cores = os.cpus().length): { profile: GfxProfile; ramGb: number; cores: number } {
  const profile: GfxProfile = gb < 8 || cores <= 4 ? 'low' : gb < 16 || cores <= 8 ? 'medium' : 'max'
  return { profile, ramGb: Math.round(gb), cores }
}

/** Записывает профиль в options.txt сборки; остальные строки файла не трогает. */
export function applyProfile(root: string, id: string, profile: GfxProfile): number {
  const p = PROFILES[profile]
  if (!p) throw new Error('Неизвестный профиль графики')
  const dir = instDir(root, id), file = path.join(dir, 'options.txt')
  fs.mkdirSync(dir, { recursive: true })
  let lines: string[] = []
  try { lines = fs.readFileSync(file, 'utf8').split(/\r?\n/) } catch { /* файла ещё нет */ }
  if (lines.length && lines[lines.length - 1] === '') lines.pop()
  const seen = new Set<string>()
  lines = lines.map(l => {
    const i = l.indexOf(':')
    if (i < 0) return l
    const k = l.slice(0, i)
    if (k in p) { seen.add(k); return `${k}:${p[k]}` }
    return l
  })
  for (const k of Object.keys(p)) if (!seen.has(k)) lines.push(`${k}:${p[k]}`)
  const tmp = file + '.tmp'
  fs.writeFileSync(tmp, lines.join('\n') + '\n')
  fs.renameSync(tmp, file)
  return Object.keys(p).length
}

/** Слабый ПК и сборка, у которой профиль графики ещё не выбирали: включает «Слабый ПК» один раз. Возвращает true, если настройки менялись. */
export function boostIfWeak(root: string, inst: Pick<Instance, 'id' | 'gfx'>, weak = recommend().profile === 'low'): boolean {
  if (!weak || inst.gfx) return false
  applyProfile(root, inst.id, 'low')
  return true
}
