import type { Settings } from '@shared/ipc'

export interface ThemePreset { id: string; name: string; accent: string; hue: number; sat: number }

export const THEMES: ThemePreset[] = [
  { id: 'helios', name: 'Helios', accent: '#D2A6D4', hue: 300, sat: 8 },
  { id: 'night', name: 'Ночной лес', accent: '#5FE3A0', hue: 150, sat: 16 },
  { id: 'dawn', name: 'Рассвет', accent: '#FFB454', hue: 22, sat: 18 },
  { id: 'nether', name: 'Незер', accent: '#FF6A3D', hue: 4, sat: 24 },
  { id: 'end', name: 'Энд', accent: '#B388FF', hue: 265, sat: 20 },
  { id: 'deep', name: 'Глубокая тьма', accent: '#3FD0FF', hue: 200, sat: 20 },
  { id: 'taiga', name: 'Тайга', accent: '#9FD8FF', hue: 212, sat: 14 },
  { id: 'graphite', name: 'Графит', accent: '#E8E8EC', hue: 0, sat: 0 }
]
export const ACCENTS = ['#D2A6D4', '#FFB454', '#FF6A3D', '#B388FF', '#3FD0FF', '#9FD8FF']
export const themeGradient = (hue: number, sat: number) => `linear-gradient(135deg, hsl(${hue} ${Math.max(sat, 10)}% 44%), hsl(${hue} ${sat}% 12%))`

/** Слабый компьютер: 4 ядра и меньше или 4 ГБ памяти и меньше. */
export const isWeakPc = (): boolean => (navigator.hardwareConcurrency || 8) <= 4 || ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) <= 4

export function applyAppearance(s: Settings): void {
  const root = document.documentElement
  root.style.setProperty('--accent', s.accent)
  root.style.setProperty('--bgh', String(s.bgHue))
  root.style.setProperty('--bgs', `${s.bgSat}%`)
  const dark = s.theme === 'dark' || (s.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches)
  document.body.dataset.theme = dark ? 'dark' : 'light'
  document.body.classList.toggle('noanim', !s.animations)
  document.body.classList.toggle('lowfx', s.lowPower === 'on' || (s.lowPower === 'auto' && isWeakPc()))
}
