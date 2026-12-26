import type { Settings } from '@shared/ipc'

export interface ThemePreset { id: string; name: string; accent: string; hue: number; sat: number }

/** Темы: акцент и оттенок фона. Интерфейс всегда тёмный, тема задаёт цвет свечения и подсветки. */
export const THEMES: ThemePreset[] = [
  { id: 'sleep', name: 'Сон', accent: '#8AA0D8', hue: 226, sat: 14 },
  { id: 'ice', name: 'Лёд', accent: '#8FB8D6', hue: 205, sat: 12 },
  { id: 'dusk', name: 'Сумерки', accent: '#A79BD6', hue: 258, sat: 14 },
  { id: 'north', name: 'Север', accent: '#7FBDB8', hue: 178, sat: 12 },
  { id: 'mist', name: 'Туман', accent: '#AEB7C4', hue: 215, sat: 6 },
  { id: 'ember', name: 'Ember', accent: '#D8715C', hue: 8, sat: 10 }
]
export const ACCENTS = ['#8AA0D8', '#8FB8D6', '#A79BD6', '#7FBDB8', '#AEB7C4', '#D8715C']
export const themeGradient = (hue: number, sat: number) => `linear-gradient(135deg, hsl(${hue} ${Math.max(sat, 10)}% 44%), hsl(${hue} ${sat}% 12%))`

/** Слабый компьютер: 4 ядра и меньше или 4 ГБ памяти и меньше. */
export const isWeakPc = (): boolean => (navigator.hardwareConcurrency || 8) <= 4 || ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) <= 4

export const isLowFx = (s: Settings): boolean => s.lowPower === 'on' || (s.lowPower === 'auto' && isWeakPc())

export function applyAppearance(s: Settings): void {
  const root = document.documentElement
  root.style.setProperty('--accent', s.accent)
  root.style.setProperty('--bgh', String(s.bgHue))
  root.style.setProperty('--bgs', `${s.bgSat}%`)
  document.body.dataset.theme = 'dark' // оформление рассчитано на тёмный фон
  document.body.classList.toggle('noanim', !s.animations)
  document.body.classList.toggle('lowfx', isLowFx(s))
}
