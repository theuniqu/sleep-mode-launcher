import { useEffect, useRef } from 'react'
import { animateModel, buildModel, defaultSkin, detectSlim, loadImage, normalizeSkin } from './model'

interface Props { src?: string | null; slim?: boolean; autoRotate?: boolean; className?: string }

/**
 * Скин-вьюер: 3D на CSS. Вращается сам и «дышит», мышью можно повернуть; через 2,5 с после отпускания вращение возвращается.
 * В режиме для слабых ПК (body.lowfx) модель неподвижна, а цикл анимации не нагружает процессор.
 */
export function SkinViewer({ src, slim, autoRotate = true, className }: Props) {
  const stage = useRef<HTMLDivElement>(null)
  const model = useRef<HTMLDivElement>(null)
  const state = useRef({ yaw: -28, pitch: -8, auto: autoRotate, drag: null as null | { x: number; y: number; yaw: number; pitch: number }, hover: false, dirty: true })

  // построение модели при смене скина
  useEffect(() => {
    let dead = false
    const m = model.current
    if (!m) return
    void loadImage(src || defaultSkin(slim ?? false)).then(img => {
      if (dead) return
      buildModel(m, normalizeSkin(img), slim ?? detectSlim(img))
      state.current.dirty = true
    }).catch(() => { if (!dead) buildModel(m, normalizeSkin(new Image()), false) })
    return () => { dead = true }
  }, [src, slim])

  // цикл анимации: не чаще ~30 кадров/с, стоит при скрытом окне и в режиме для слабых ПК
  useEffect(() => {
    let raf = 0; let last = 0; let frameAt = 0; let resume: ReturnType<typeof setTimeout> | undefined
    const s = state.current
    const apply = () => { if (model.current) model.current.style.transform = `rotateX(${s.pitch}deg) rotateY(${s.yaw}deg)` }
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick)
      if (s.dirty) { s.dirty = false; apply() } // поворот мышью применяется раз в кадр
      if (document.hidden || document.body.classList.contains('lowfx')) { last = t; return }
      if (t - frameAt < 33) return
      frameAt = t
      if (s.auto && !s.hover) { s.yaw += (t - last) * 0.018; apply() }
      last = t
      if (model.current) animateModel(model.current, t)
    }
    raf = requestAnimationFrame(tick)
    const el = stage.current!
    const down = (e: PointerEvent) => { s.drag = { x: e.clientX, y: e.clientY, yaw: s.yaw, pitch: s.pitch }; s.auto = false; clearTimeout(resume); el.setPointerCapture(e.pointerId) }
    const move = (e: PointerEvent) => { if (!s.drag) return; s.yaw = s.drag.yaw + (e.clientX - s.drag.x) * 0.6; s.pitch = Math.max(-40, Math.min(40, s.drag.pitch - (e.clientY - s.drag.y) * 0.4)); s.dirty = true }
    const up = () => { s.drag = null; resume = setTimeout(() => { if (!s.drag && autoRotate) s.auto = true }, 2500) }
    const enter = () => { s.hover = true }
    const leave = () => { s.hover = false }
    el.addEventListener('pointerdown', down); el.addEventListener('pointermove', move); el.addEventListener('pointerup', up)
    el.addEventListener('pointerenter', enter); el.addEventListener('pointerleave', leave)
    return () => {
      cancelAnimationFrame(raf); clearTimeout(resume)
      el.removeEventListener('pointerdown', down); el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up)
      el.removeEventListener('pointerenter', enter); el.removeEventListener('pointerleave', leave)
    }
  }, [autoRotate])

  return (
    <div ref={stage} className={`skin-stage ${className ?? ''}`}>
      <div className="scene"><div ref={model} className="model" /></div>
      <div className="floor" />
    </div>
  )
}
