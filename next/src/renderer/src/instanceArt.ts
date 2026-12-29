// Обложки и иконки сборок: файлы лежат в assets и подключаются сборщиком (с хэшами в имени).
import type { Instance, Loader } from '@shared/ipc'

const covers = import.meta.glob('./assets/covers/*.thumb.jpg', { eager: true, query: '?url', import: 'default' }) as Record<string, string>
const icons = import.meta.glob('./assets/icons/*.svg', { eager: true, query: '?url', import: 'default' }) as Record<string, string>
const byName = (m: Record<string, string>, re: RegExp): Record<string, string> => Object.fromEntries(Object.entries(m).map(([p, u]) => [p.replace(re, ''), u]))
const COVER_URL = byName(covers, /^.*\/|\.thumb\.jpg$/g)
const ICON_URL = byName(icons, /^.*\/|\.svg$/g)

export const COVER_NAMES = Object.keys(COVER_URL)
export const ICON_NAMES = Object.keys(ICON_URL)
export const LOADER_NAMES: Record<Loader, string> = { vanilla: 'Vanilla', fabric: 'Fabric', quilt: 'Quilt', forge: 'Forge', neoforge: 'NeoForge' }

/** Обложка: выбранная или стабильная по идентификатору сборки. */
export function coverUrl(i: Pick<Instance, 'id' | 'cover'>): string {
  const name = i.cover && COVER_URL[i.cover] ? i.cover : COVER_NAMES[[...i.id].reduce((a, c) => a + c.charCodeAt(0), 0) % Math.max(1, COVER_NAMES.length)]
  return name ? COVER_URL[name]! : ''
}
export const coverFor = (name: string): string => COVER_URL[name] ?? ''
export const iconUrl = (i: Pick<Instance, 'icon'> | null): string => ICON_URL[i?.icon ?? 'cube'] ?? ICON_URL['cube'] ?? ''
export const iconFor = (name: string): string => ICON_URL[name] ?? ''

export function ago(t: number | null): string {
  if (!t) return 'не запускалась'
  const m = Math.round((Date.now() - t) / 60000)
  if (m < 1) return 'только что'
  if (m < 60) return `${m} мин назад`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} ч назад`
  const d = Math.round(h / 24)
  return d < 30 ? `${d} дн назад` : new Date(t).toLocaleDateString('ru-RU')
}

export function playtime(ms: number): string {
  const min = Math.round(ms / 60000)
  if (min < 1) return '—'
  return min < 60 ? `${min} мин` : `${Math.floor(min / 60)} ч ${min % 60} мин`
}

/** Авторские сборки: они живут на своей странице и не показываются на главной. */
export const HOUSEGUIDE = [
  { name: 'HouseGuide Fabric 1.21.1', mc: '1.21.1', loader: 'fabric' },
  { name: 'HouseGuide Forge 1.12.2', mc: '1.12.2', loader: 'forge' }
] as const
export const AUTHOR_NAMES = [...HOUSEGUIDE.map(p => p.name), 'SleepFX', 'Sleep Atmosphere', 'Sleep Adventures']
