import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { isFestive } from '@shared/festive'
import { useSettings } from '../useSettings'
import { usePlay } from '../play'
import { isLowFx } from '../theme'

const FPS = 30
const MAX_FLAKES = 110
const BULBS = ['#ffc46b', '#ff7a6b', '#7fd6a4', '#86b8ff']

interface Flake { x: number; y: number; r: number; v: number; sway: number; phase: number; spin: number; a: number; crystal: boolean }

/** Снежинка рисуется один раз на маленький холст, дальше копируется готовой картинкой. */
function sprite(draw: (g: CanvasRenderingContext2D) => void): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = c.height = 48
  const g = c.getContext('2d')!
  g.translate(24, 24); draw(g)
  return c
}
const softFlake = () => sprite(g => {
  const grad = g.createRadialGradient(0, 0, 0, 0, 0, 23)
  grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(.35, 'rgba(240,246,255,.75)'); grad.addColorStop(1, 'rgba(225,236,255,0)')
  g.fillStyle = grad; g.fillRect(-24, -24, 48, 48)
})
const crystalFlake = () => sprite(g => {
  g.strokeStyle = '#eef4ff'; g.lineWidth = 2.4; g.lineCap = 'round'
  for (let i = 0; i < 6; i++) {
    g.rotate(Math.PI / 3)
    g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -21)
    g.moveTo(0, -11); g.lineTo(-5, -16); g.moveTo(0, -11); g.lineTo(5, -16); g.stroke()
  }
})

function makeFlake(w: number, h: number, i: number): Flake {
  const depth = Math.random() // 0 — далеко, 1 — близко
  const crystal = i % 9 === 0
  return {
    x: Math.random() * w, y: Math.random() * h, crystal,
    r: crystal ? 5 + Math.random() * 3 : 1.6 + depth * 3.4,
    v: 14 + depth * 30, sway: 6 + Math.random() * 14, phase: Math.random() * 6.28,
    spin: (Math.random() - .5) * .8, a: crystal ? .5 : .28 + depth * .5
  }
}

function drawGarland(c: HTMLCanvasElement, t: number): void {
  const g = c.getContext('2d')!, w = c.width, step = 46, span = step * 4
  g.clearRect(0, 0, w, c.height)
  const sag = (x: number) => { const k = (x % span) / span; return 2 + 4 * 11 * k * (1 - k) }
  g.strokeStyle = 'rgba(120,140,135,.55)'; g.lineWidth = 1.2; g.beginPath(); g.moveTo(0, 2)
  for (let x = 0; x <= w; x += 6) g.lineTo(x, sag(x))
  g.stroke()
  for (let i = 0, x = step / 2; x < w; x += step, i++) {
    const y = sag(x) + 5, on = .55 + .45 * Math.sin(t * 1.5 + i * 1.9)
    g.fillStyle = 'rgba(120,140,135,.9)'; g.fillRect(x - 1.5, y - 5, 3, 3)
    g.fillStyle = BULBS[i % BULBS.length]!
    g.globalAlpha = .16 * on; g.beginPath(); g.arc(x, y, 9, 0, 6.29); g.fill()
    g.globalAlpha = .4 + .6 * on; g.beginPath(); g.ellipse(x, y, 2.7, 3.7, 0, 0, 6.29); g.fill()
    g.globalAlpha = 1
  }
}

/**
 * Новогоднее оформление: снег и гирлянда. Один таймер на 30 кадров в секунду вместо частоты монитора.
 * Анимация стоит, когда окно скрыто или не в фокусе и пока идёт игра; на слабом ПК и без анимаций остаётся неподвижный кадр.
 * Системный «меньше движения» не учитывается: в Windows его часто выключают ради скорости, а у снега есть свой выключатель.
 */
export function Festive() {
  const { settings } = useSettings()
  const { game } = usePlay()
  const on = isFestive(settings.festive)
  const still = !settings.animations || isLowFx(settings)
  const paused = still || game.running
  const snowRef = useRef<HTMLCanvasElement>(null)
  const lightsRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => { document.body.classList.toggle('festive', on) }, [on])
  useEffect(() => {
    const snow = snowRef.current, lights = lightsRef.current
    if (!on || !snow || !lights) return
    const g = snow.getContext('2d')!, soft = softFlake(), crystal = crystalFlake()
    let flakes: Flake[] = [], w = 0, h = 0, timer = 0, frame = 0, last = 0, time = 0
    const draw = (): void => {
      g.clearRect(0, 0, w, h)
      for (const f of flakes) {
        const x = f.x + Math.sin(time * .7 + f.phase) * f.sway
        g.globalAlpha = f.a
        if (f.crystal) { g.save(); g.translate(x, f.y); g.rotate(f.phase + time * f.spin); g.drawImage(crystal, -f.r, -f.r, f.r * 2, f.r * 2); g.restore() }
        else g.drawImage(soft, x - f.r, f.y - f.r, f.r * 2, f.r * 2)
      }
      g.globalAlpha = 1
    }
    const tick = (): void => {
      timer = 0
      const now = performance.now(), dt = Math.min(.1, (now - last) / 1000)
      last = now; time += dt
      for (const f of flakes) {
        f.y += f.v * dt; f.x += 5 * dt
        if (f.y > h + 10) { f.y = -10; f.x = Math.random() * w }
        if (f.x > w + 24) f.x = -24
      }
      draw()
      if (frame++ % 3 === 0) drawGarland(lights, time) // огоньки меняются медленно, им хватает 10 кадров
      timer = window.setTimeout(tick, 1000 / FPS)
    }
    const sync = (): void => {
      const run = !paused && !document.hidden && document.hasFocus()
      if (run && !timer) { last = performance.now(); timer = window.setTimeout(tick, 0) }
      else if (!run && timer) { clearTimeout(timer); timer = 0 }
    }
    const resize = (): void => {
      const k = Math.min(1, 1400 / innerWidth) // на большом экране холст меньше окна: мягким снежинкам этого достаточно
      const nw = Math.round(innerWidth * k), nh = Math.round(innerHeight * k)
      if (nw === w && nh === h) return
      w = snow.width = nw; h = snow.height = nh
      const count = Math.min(MAX_FLAKES, Math.round(w * h / 11000))
      flakes = Array.from({ length: count }, (_, i) => flakes[i] ?? makeFlake(w, h, i))
      for (const f of flakes) if (f.y > h) f.y = Math.random() * h
      lights.width = lights.clientWidth; lights.height = lights.clientHeight
      draw(); drawGarland(lights, time)
    }
    resize(); sync()
    addEventListener('resize', resize); addEventListener('focus', sync); addEventListener('blur', sync)
    document.addEventListener('visibilitychange', sync)
    return () => {
      clearTimeout(timer)
      removeEventListener('resize', resize); removeEventListener('focus', sync); removeEventListener('blur', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [on, paused])

  if (!on) return null
  return (
    <>
      {createPortal(<><Firs /><canvas ref={snowRef} className="snow" /></>, document.getElementById('wallpaper')!)}
      <canvas ref={lightsRef} className="garland" aria-hidden />
    </>
  )
}

/** Ёлка из ярусов: x — середина, b — основание, s — высота. */
const fir = (x: number, b: number, s: number): string => {
  const tier = (top: number, bot: number, half: number) => `M${x} ${b - s * top}L${x + s * half} ${b - s * bot}L${x - s * half} ${b - s * bot}Z`
  return tier(1, .62, .15) + tier(.78, .34, .22) + tier(.52, .06, .3) + `M${x - s * .03} ${b - s * .08}h${s * .06}V${b + 6}h${-s * .06}Z`
}
const BACK = [40, 118, 205, 300, 372, 470, 560, 655, 738, 830, 925, 1010, 1100, 1180].map((x, i) => fir(x, 176, 84 + (i * 37) % 46)).join('')
const FRONT = [8, 90, 262, 420, 1000, 1150, 1235].map((x, i) => fir(x, 204, 118 + (i * 29) % 50)).join('')
function Firs() {
  return (
    <svg className="firs" viewBox="0 0 1240 220" preserveAspectRatio="xMidYMax slice" aria-hidden>
      <path className="f1" d={BACK} /><path className="f1" d="M0 172Q310 150 620 170T1240 164V220H0Z" />
      <path className="f2" d={FRONT} /><path className="f3" d="M0 200Q260 176 560 200T1240 190V220H0Z" />
    </svg>
  )
}
