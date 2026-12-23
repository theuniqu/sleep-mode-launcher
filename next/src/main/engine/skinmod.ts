// Мод скинов по сети (CustomSkinLoader): показывает скины игроков по нику, на любом лаунчере и на серверах без лицензии.
// Ставится в любую сборку с загрузчиком модов одним нажатием; автоматически — если включено в настройках.
import fs from 'node:fs'
import path from 'node:path'
import type { Instance } from '@shared/ipc'
import * as mods from './mods'
import * as mr from './modrinth'

export const PROJECT = 'customskinloader'
const SKIN_JAR = /customskinloader.*\.jar(\.disabled)?$/i
/** Загрузчики, под которые есть версии мода (Quilt читает Fabric-моды). */
export const SUPPORTED = new Set(['fabric', 'quilt', 'forge', 'neoforge'])

export const findJar = (files: string[]): string | null => files.find(f => SKIN_JAR.test(f)) ?? null

export interface SkinModStatus { supported: boolean; installed: boolean; enabled: boolean; file: string | null }

export function status(root: string, inst: Pick<Instance, 'id' | 'loader'>): SkinModStatus {
  const supported = SUPPORTED.has(inst.loader)
  let files: string[] = []
  try { files = fs.readdirSync(mods.modsDir(root, inst.id)) } catch { /* папки модов ещё нет */ }
  const file = findJar(files)
  return { supported, installed: Boolean(file), enabled: Boolean(file && !file.endsWith('.disabled')), file }
}

export async function install(root: string, inst: Pick<Instance, 'id' | 'loader' | 'mc'>, signal?: AbortSignal): Promise<string[]> {
  if (!SUPPORTED.has(inst.loader)) throw new Error('Для этого загрузчика мод скинов недоступен: нужен Fabric, Quilt, Forge или NeoForge')
  if (status(root, inst).installed) return []
  const loader = inst.loader === 'quilt' ? 'fabric' : inst.loader
  const plan = await mr.plan(PROJECT, { loader, mc: inst.mc }, new Set(), signal)
  return mods.installPlan(root, inst.id, plan, { signal })
}

export function remove(root: string, inst: Pick<Instance, 'id'>): boolean {
  let files: string[] = []
  try { files = fs.readdirSync(mods.modsDir(root, inst.id)) } catch { return false }
  const file = findJar(files)
  if (!file) return false
  fs.rmSync(path.join(mods.modsDir(root, inst.id), file), { force: true })
  return true
}

/** Тихая установка для новых сборок: сбой (нет сети, нет версии) не мешает создать сборку. */
export async function autoInstall(root: string, inst: Pick<Instance, 'id' | 'loader' | 'mc'>): Promise<boolean> {
  try { return (await install(root, inst)).length > 0 } catch { return false }
}

/** Свой источник скинов в CustomSkinLoader: локальная папка, первым в списке. Так в игре виден скин,
 *  выбранный в лаунчере, даже с офлайн-ником, которого нет ни на Mojang, ни на Ely.by. */
export const LOCAL_SOURCE = 'SleepModeLocal'
const MARK = '.sleepmode'

export function localSource(slim: boolean): Record<string, unknown> {
  return { name: LOCAL_SOURCE, type: 'Legacy', checkPNG: false, skin: 'LocalSkin/skins/{USERNAME}.png', model: slim ? 'slim' : 'default' }
}

/** Ставит источник первым в списке загрузки; возвращает новый конфиг или null, если менять нечего. */
export function withLocalFirst(config: Record<string, unknown>, slim: boolean): Record<string, unknown> | null {
  const list = Array.isArray(config['loadlist']) ? (config['loadlist'] as Record<string, unknown>[]) : []
  const mine = localSource(slim)
  if (JSON.stringify(list[0]) === JSON.stringify(mine)) return null
  return { ...config, loadlist: [mine, ...list.filter(x => x?.['name'] !== LOCAL_SOURCE)] }
}

/** Перед запуском: кладёт выбранный в лаунчере скин игрока в папку мода и подключает её. Ничего не делает без мода. */
export function prepareLocalSkin(root: string, instId: string, username: string, skin: { data: string; slim: boolean } | null): boolean {
  if (!status(root, { id: instId, loader: 'fabric' }).enabled || !/^\w{1,16}$/.test(username)) return false
  const base = path.join(root, 'instances', instId, 'CustomSkinLoader')
  const skinsDir = path.join(base, 'LocalSkin', 'skins')
  const png = path.join(skinsDir, `${username}.png`)
  const mark = path.join(skinsDir, `${username}${MARK}`)
  const m = skin && /^data:image\/png;base64,(.+)$/.exec(skin.data)
  if (!skin || !m) {
    // скин в лаунчере сняли: убираем только тот файл, что клали сами
    if (fs.existsSync(mark)) { fs.rmSync(png, { force: true }); fs.rmSync(mark, { force: true }) }
    return false
  }
  fs.mkdirSync(skinsDir, { recursive: true })
  fs.writeFileSync(png, Buffer.from(m[1]!, 'base64'))
  fs.writeFileSync(mark, '')
  const cfgFile = path.join(base, 'CustomSkinLoader.json')
  let cfg: Record<string, unknown> | null = null
  try { cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')) as Record<string, unknown> } catch { /* мод ещё не запускался */ }
  if (cfg && Array.isArray(cfg['loadlist'])) {
    const next = withLocalFirst(cfg, skin.slim)
    if (next) fs.writeFileSync(cfgFile, JSON.stringify(next, null, 2))
  } else {
    // конфига ещё нет: мод сам добавит источник из ExtraList в начало списка при первом запуске
    fs.mkdirSync(path.join(base, 'ExtraList'), { recursive: true })
    fs.writeFileSync(path.join(base, 'ExtraList', `${LOCAL_SOURCE}.json`), JSON.stringify(localSource(skin.slim), null, 2))
  }
  return true
}
