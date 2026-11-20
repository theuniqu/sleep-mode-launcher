// Загрузчики модов.
//  Fabric / Quilt — профиль version.json из официальных meta-API (inheritsFrom).
//  Forge / NeoForge — официальные установщики (installer.jar --installClient), проверка SHA-1.
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fetchJson, downloadFile, HttpError, UA } from './net'
import type { Tracker } from './progress'
import type { Loader } from '@shared/ipc'

const META_API = {
  fabric: 'https://meta.fabricmc.net/v2/versions/loader',
  quilt: 'https://meta.quiltmc.org/v3/versions/loader'
} as const
export const INSTALLER_LOADERS: Loader[] = ['forge', 'neoforge']
const FORGE_MAVEN = 'https://maven.minecraftforge.net/net/minecraftforge/forge'
const NEO_MAVEN = 'https://maven.neoforged.net/releases/net/neoforged/neoforge'

export interface LoaderVersion { version: string; stable: boolean; full?: string }
export interface InstalledLoader { id: string; loaderVersion: string }

interface MavenEntry { mc: string | null; version: string; full: string; stable: boolean }
const memo: { forge?: MavenEntry[]; neoforge?: MavenEntry[] } = {}

async function text(url: string, signal?: AbortSignal): Promise<string> {
  const r = await fetch(url, { signal, headers: { 'User-Agent': UA } })
  if (!r.ok) throw new HttpError(r.status, url)
  return (await r.text()).trim()
}

/** NeoForge: версия загрузчика → версия Minecraft (21.1.77 → 1.21.1; 26.3.0.113 → 26.3). */
export function neoMc(v: string): string | null {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:\.(\d+))?/.exec(v)
  if (!m) return null
  const [A, B, C] = [Number(m[1]), Number(m[2]), Number(m[3])]
  if (A >= 26) return `${A}.${B}${C ? '.' + C : ''}`
  if (A < 20) return null
  return `1.${A}${B ? '.' + B : ''}`
}

async function allForge(signal?: AbortSignal): Promise<MavenEntry[]> {
  if (memo.forge) return memo.forge
  const xml = await text('https://maven.minecraftforge.net/net/minecraftforge/forge/maven-metadata.xml', signal)
  const promos = (await fetchJson<{ promos: Record<string, string> }>('https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json', { signal })).promos
  const out = [...xml.matchAll(/<version>([^<]+)<\/version>/g)].map(m => {
    const full = m[1]!
    const i = full.indexOf('-')
    const mc = full.slice(0, i)
    const base = full.slice(i + 1).split('-')[0]!
    return { mc, version: base, full, stable: promos[`${mc}-recommended`] === base }
  })
  return (memo.forge = out)
}

async function allNeo(signal?: AbortSignal): Promise<MavenEntry[]> {
  if (memo.neoforge) return memo.neoforge
  const j = await fetchJson<{ versions: string[] }>('https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge', { signal })
  const out = j.versions.map(v => ({ mc: neoMc(v), version: v, full: v, stable: !/-(beta|alpha|rc)/i.test(v) })).filter(x => x.mc !== null)
  return (memo.neoforge = out)
}

/** Версии загрузчика для версии Minecraft, новые первыми (пусто — загрузчик её не поддерживает). */
export async function versionsFor(loader: Loader, mc: string, signal?: AbortSignal): Promise<LoaderVersion[]> {
  if (loader === 'fabric' || loader === 'quilt') {
    // 400/404 у meta-API значит «для этой версии загрузчика нет», а не сбой
    const arr = await fetchJson<{ loader: { version: string; stable?: boolean } }[]>(`${META_API[loader]}/${encodeURIComponent(mc)}`, { signal })
      .catch((e: unknown) => { if (e instanceof HttpError && (e.status === 400 || e.status === 404)) return []; throw e })
    return arr.map(x => ({ version: x.loader.version, stable: loader === 'quilt' ? !/-/.test(x.loader.version) : Boolean(x.loader.stable) }))
  }
  if (loader === 'forge' || loader === 'neoforge') {
    const all = await (loader === 'forge' ? allForge(signal) : allNeo(signal))
    return all.filter(x => x.mc === mc).reverse().map(x => ({ version: x.version, stable: x.stable, full: x.full }))
  }
  throw new Error(`Неизвестный загрузчик: ${loader}`)
}

/** Для каких версий Minecraft доступен загрузчик (для фильтра списка в интерфейсе). */
export async function minecraftVersionsFor(loader: Loader, signal?: AbortSignal): Promise<string[]> {
  if (loader === 'fabric' || loader === 'quilt') {
    const r = await fetchJson<{ version: string }[]>(META_API[loader].replace('/loader', '/game'), { signal })
    return r.map(x => x.version)
  }
  const all = await (loader === 'forge' ? allForge(signal) : allNeo(signal))
  return [...new Set(all.map(x => x.mc).filter((x): x is string => x !== null))]
}

const pickVersion = (list: LoaderVersion[], wanted: string | undefined, loader: string, mc: string): LoaderVersion => {
  if (!list.length) throw new Error(`${loader[0]!.toUpperCase() + loader.slice(1)} недоступен для Minecraft ${mc}`)
  const pick = wanted ? list.find(x => x.version === wanted) : (list.find(x => x.stable) ?? list[0])
  if (!pick) throw new Error(`Версия ${loader} ${wanted} не найдена для ${mc}`)
  return pick
}

/** Fabric/Quilt: профиль version.json кладётся в versions/<id>/. */
export async function installProfile(root: string, loader: 'fabric' | 'quilt', mc: string, loaderVersion: string | undefined, signal?: AbortSignal): Promise<InstalledLoader> {
  const pick = pickVersion(await versionsFor(loader, mc, signal), loaderVersion, loader, mc)
  const prof = await fetchJson<{ id: string }>(`${META_API[loader]}/${encodeURIComponent(mc)}/${encodeURIComponent(pick.version)}/profile/json`, { signal })
  const dir = path.join(root, 'versions', prof.id)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, prof.id + '.json'), JSON.stringify(prof))
  return { id: prof.id, loaderVersion: pick.version }
}

export interface InstallerOptions { javaPath: string; tracker: Tracker; signal?: AbortSignal; onLine?: (line: string) => void }

/** Forge/NeoForge: установщик сам докачивает библиотеки и прогоняет процессоры (патч клиента). */
export async function installWithInstaller(root: string, loader: 'forge' | 'neoforge', mc: string, loaderVersion: string | undefined, { javaPath, tracker, signal, onLine = () => {} }: InstallerOptions): Promise<InstalledLoader> {
  const pick = pickVersion(await versionsFor(loader, mc, signal), loaderVersion, loader, mc)
  const full = pick.full ?? pick.version
  const marker = path.join(root, 'cache', 'loaders', `${loader}-${full}.json`)
  try {
    const m = JSON.parse(fs.readFileSync(marker, 'utf8')) as { id: string }
    if (fs.existsSync(path.join(root, 'versions', m.id, m.id + '.json'))) return { id: m.id, loaderVersion: pick.version }
  } catch { /* установки ещё не было */ }

  const title = loader === 'forge' ? 'Forge' : 'NeoForge'
  tracker.begin('loader', `Установка ${title} ${pick.version}`, 0.12)
  const base = loader === 'forge' ? `${FORGE_MAVEN}/${full}/forge-${full}` : `${NEO_MAVEN}/${full}/neoforge-${full}`
  const jar = path.join(root, 'cache', 'installers', `${loader}-${full}-installer.jar`)
  const sha1 = (await text(base + '-installer.jar.sha1', signal)).split(/\s/)[0]!
  tracker.addWork(1, 0)
  await downloadFile(base + '-installer.jar', jar, { sha1, signal, onBytes: () => {} })
  tracker.file()

  const profiles = path.join(root, 'launcher_profiles.json') // установщик требует этот файл
  if (!fs.existsSync(profiles)) fs.writeFileSync(profiles, JSON.stringify({ profiles: {}, version: 3 }))
  const vdir = path.join(root, 'versions')
  const before = new Set(fs.existsSync(vdir) ? fs.readdirSync(vdir) : [])

  await new Promise<void>((resolve, reject) => {
    const p = spawn(javaPath, ['-jar', jar, '--installClient', root], { cwd: root, windowsHide: true })
    const tail: string[] = []
    const onData = (d: Buffer) => String(d).split(/\r?\n/).filter(Boolean).forEach(l => {
      tail.push(l); if (tail.length > 40) tail.shift()
      onLine(l); tracker.setLabel(`Установка ${title}: ${l.slice(0, 60)}`)
    })
    p.stdout.on('data', onData); p.stderr.on('data', onData)
    signal?.addEventListener('abort', () => { try { p.kill() } catch { /* уже завершён */ } reject(Object.assign(new Error('Отменено'), { name: 'AbortError' })) }, { once: true })
    p.on('error', reject)
    p.on('close', code => (code === 0 ? resolve() : reject(new Error(`Установщик ${loader} завершился с кодом ${code}: ${tail.slice(-3).join(' | ')}`))))
  })

  const has = (n: string) => fs.existsSync(path.join(vdir, n, n + '.json'))
  const id = fs.readdirSync(vdir).filter(n => !before.has(n) && has(n)).find(n => n.toLowerCase().includes(loader))
    ?? fs.readdirSync(vdir).find(n => n.toLowerCase().includes(loader) && n.includes(pick.version))
  if (!id) throw new Error('Установщик отработал, но профиль версии не найден')
  fs.mkdirSync(path.dirname(marker), { recursive: true })
  fs.writeFileSync(marker, JSON.stringify({ id }))
  return { id, loaderVersion: pick.version }
}
