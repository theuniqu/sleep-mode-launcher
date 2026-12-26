import type { FestiveMode } from './ipc'

/** Новогодние дни: с 1 декабря по 14 января включительно. */
export const inSeason = (d: Date): boolean => d.getMonth() === 11 || (d.getMonth() === 0 && d.getDate() <= 14)
export const isFestive = (mode: FestiveMode | undefined, d = new Date()): boolean => mode === 'on' || (mode !== 'off' && inSeason(d))

const days = (n: number): string => {
  const t = n % 100, o = n % 10
  return `${n} ${t > 10 && t < 15 ? 'дней' : o === 1 ? 'день' : o > 1 && o < 5 ? 'дня' : 'дней'}`
}
/** Подпись на главной: сколько осталось до праздника или поздравление; вне сезона пусто. */
export function newYearLabel(d = new Date()): string | null {
  if (!inSeason(d)) return null
  if (d.getMonth() === 0) return `С Новым ${d.getFullYear()} годом!`
  const left = 32 - d.getDate() // по календарным дням: 31 декабря — остался 1 день
  return left === 1 ? 'Новый год уже завтра' : `До Нового года ${days(left)}`
}
