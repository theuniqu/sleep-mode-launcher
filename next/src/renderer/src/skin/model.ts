// 3D-предпросмотр скина на CSS (без WebGL, почти не ест память). Скин 64×64, новый формат.
export const U = 8 // пикселей экрана на 1 пиксель текстуры

interface PartDef { t: [number, number]; s: [number, number, number]; c: [number, number]; k: PartKey; pv: number }
type PartKey = 'head' | 'body' | 'ra' | 'la' | 'rl' | 'll'

// t: начало блока в текстуре, s: [ширина, высота, глубина], c: центр в модели, pv: точка вращения
const PARTS: PartDef[] = [
  { t: [0, 0], s: [8, 8, 8], c: [0, -10], k: 'head', pv: 4 },
  { t: [16, 16], s: [8, 12, 4], c: [0, 0], k: 'body', pv: 0 },
  { t: [40, 16], s: [4, 12, 4], c: [-6, 0], k: 'ra', pv: -6 },
  { t: [32, 48], s: [4, 12, 4], c: [6, 0], k: 'la', pv: -6 },
  { t: [0, 16], s: [4, 12, 4], c: [-2, 12], k: 'rl', pv: -6 },
  { t: [16, 48], s: [4, 12, 4], c: [2, 12], k: 'll', pv: -6 }
]
// внешний слой скина (волосы, куртка, рукава, штаны) — чуть больше основного
const OVERLAYS: PartDef[] = [
  { t: [32, 0], s: [8, 8, 8], c: [0, -10], k: 'head', pv: 4 },
  { t: [16, 32], s: [8, 12, 4], c: [0, 0], k: 'body', pv: 0 },
  { t: [40, 32], s: [4, 12, 4], c: [-6, 0], k: 'ra', pv: -6 },
  { t: [48, 48], s: [4, 12, 4], c: [6, 0], k: 'la', pv: -6 },
  { t: [0, 32], s: [4, 12, 4], c: [-2, 12], k: 'rl', pv: -6 },
  { t: [0, 48], s: [4, 12, 4], c: [2, 12], k: 'll', pv: -6 }
]
// яркость граней: перед, зад, правая, левая, верх, низ — объём читается как при освещении сверху-спереди
const SHADE = [1.0, 0.9, 0.8, 0.93, 1.1, 0.68]

const STEVE = { skin: '#b98868', hair: '#5b3d25', shirt: '#2fb5c4', pants: '#3a3f9e', shoes: '#707070', eye: '#4a3c88' }

/** Стандартный скин «Стив», нарисованный кодом (без файла). */
export function defaultSkin(slim = false): string {
  const c = STEVE
  const cv = document.createElement('canvas'); cv.width = cv.height = 64
  const x = cv.getContext('2d')!
  const box = (t: [number, number], s: [number, number, number], col: string) => { x.fillStyle = col; x.fillRect(t[0], t[1], 2 * s[2] + 2 * s[0], s[2] + s[1]) }
  box([0, 0], [8, 8, 8], c.skin)
  x.fillStyle = c.hair; x.fillRect(8, 0, 8, 2); x.fillRect(0, 8, 32, 2); x.fillRect(8, 8, 8, 2); x.fillRect(8, 8, 1, 3); x.fillRect(15, 8, 1, 3); x.fillRect(24, 8, 8, 8)
  x.fillStyle = '#fff'; x.fillRect(9, 12, 2, 1); x.fillRect(13, 12, 2, 1)
  x.fillStyle = c.eye; x.fillRect(10, 12, 1, 1); x.fillRect(13, 12, 1, 1)
  x.fillStyle = '#8a5a3c'; x.fillRect(11, 14, 2, 1); x.fillStyle = '#6a3f2c'; x.fillRect(10, 15, 4, 1)
  box([16, 16], [8, 12, 4], c.shirt)
  const aw = slim ? 3 : 4
  box([40, 16], [aw, 12, 4], c.skin); x.fillStyle = c.shirt; x.fillRect(44, 20, aw, 4); x.fillRect(40, 20, 8 + 2 * aw, 4)
  box([32, 48], [aw, 12, 4], c.skin); x.fillStyle = c.shirt; x.fillRect(36, 52, aw, 4); x.fillRect(32, 52, 8 + 2 * aw, 4)
  box([0, 16], [4, 12, 4], c.pants); box([16, 48], [4, 12, 4], c.pants)
  x.fillStyle = c.shoes; x.fillRect(4, 31, 4, 1); x.fillRect(0, 30, 16, 2); x.fillRect(20, 63, 4, 1); x.fillRect(16, 62, 16, 2)
  return cv.toDataURL()
}

type Img = HTMLImageElement | HTMLCanvasElement

/** Все пиксели непрозрачные (альфа от 128). */
export const isOpaque = (rgba: ArrayLike<number>): boolean => { for (let i = 3; i < rgba.length; i += 4) if (rgba[i]! < 128) return false; return true }

/** Старые скины 64×32 приводятся к 64×64: левые рука и нога — зеркальные копии правых, как делает сама игра. */
export function normalizeSkin(img: Img): Img {
  if (img.height !== 32) return img
  const cv = document.createElement('canvas'); cv.width = cv.height = 64
  const x = cv.getContext('2d', { willReadFrequently: true })!
  x.imageSmoothingEnabled = false
  x.drawImage(img, 0, 0)
  // правило самой игры: если в правой половине нет ни одного прозрачного пикселя, слой шапки — просто заливка, и он скрывается
  if (isOpaque(x.getImageData(32, 0, 32, 32).data)) x.clearRect(32, 0, 32, 16)
  const flip = (sx: number, sy: number, w: number, h: number, dx: number, dy: number) => { x.save(); x.translate(dx + w, dy); x.scale(-1, 1); x.drawImage(img, sx, sy, w, h, 0, 0, w, h); x.restore() }
  const limb = (ox: number, oy: number, nx: number, ny: number) => {
    flip(ox + 4, oy, 4, 4, nx + 4, ny); flip(ox + 8, oy, 4, 4, nx + 8, ny)
    flip(ox, oy + 4, 4, 12, nx + 8, ny + 4); flip(ox + 4, oy + 4, 4, 12, nx + 4, ny + 4)
    flip(ox + 8, oy + 4, 4, 12, nx, ny + 4); flip(ox + 12, oy + 4, 4, 12, nx + 12, ny + 4)
  }
  limb(0, 16, 16, 48); limb(40, 16, 32, 48)
  return cv
}

/** Тонкие руки (Alex): у них нет 4-го столбца текстуры руки, он прозрачен. */
export function detectSlim(img: Img): boolean {
  try {
    const cv = document.createElement('canvas'); cv.width = cv.height = 64
    const x = cv.getContext('2d', { willReadFrequently: true })!
    x.drawImage(normalizeSkin(img), 0, 0)
    return x.getImageData(55, 24, 1, 1).data[3] === 0 && x.getImageData(54, 24, 1, 1).data[3] === 0
  } catch { return false }
}

/** Фрагмент текстуры как dataURL с запечённой тенью грани; для полностью прозрачного фрагмента (skipEmpty) — null. */
function faceURL(img: Img, sx: number, sy: number, w: number, h: number, skipEmpty: boolean, shade: number): string | null {
  const c = document.createElement('canvas'); c.width = w; c.height = h
  const x = c.getContext('2d', { willReadFrequently: skipEmpty })!
  x.imageSmoothingEnabled = false
  x.drawImage(img, sx, sy, w, h, 0, 0, w, h)
  if (skipEmpty) { const d = x.getImageData(0, 0, w, h).data; let any = false; for (let i = 3; i < d.length; i += 4) if (d[i]! > 8) { any = true; break } if (!any) return null }
  if (shade !== 1) { x.globalCompositeOperation = 'source-atop'; x.fillStyle = shade < 1 ? `rgba(0,0,0,${(1 - shade).toFixed(3)})` : `rgba(255,255,255,${Math.min(0.5, (shade - 1) * 0.8).toFixed(3)})`; x.fillRect(0, 0, w, h) }
  return c.toDataURL()
}

function addPart(root: HTMLElement, img: Img, def: PartDef, inflate: number, overlay: boolean, slim: boolean): void {
  const arm = def.k === 'ra' || def.k === 'la'
  const [ox, oy] = def.t
  const [w, h, d] = arm && slim ? [3, def.s[1], def.s[2]] : def.s
  const center: [number, number] = arm && slim ? [def.c[0] + (def.c[0] < 0 ? 0.5 : -0.5), def.c[1]] : def.c // тонкая рука ближе к телу
  const W = w + 2 * inflate; const H = h + 2 * inflate; const D = d + 2 * inflate
  const part = document.createElement('div')
  part.className = 'part' + (overlay ? ' over' : '')
  part.dataset['k'] = def.k; part.dataset['cx'] = String(center[0] * U); part.dataset['cy'] = String(center[1] * U)
  part.style.transformOrigin = `0px ${def.pv * U}px 0px`
  part.style.transform = `translate3d(${center[0] * U}px, ${center[1] * U}px, 0)`
  // грань: [sx, sy, w, h в текстуре, размеры на экране, transform]
  const faces: [number, number, number, number, number, number, string][] = [
    [ox + d, oy + d, w, h, W, H, `translateZ(${(D * U) / 2}px)`],
    [ox + 2 * d + w, oy + d, w, h, W, H, `rotateY(180deg) translateZ(${(D * U) / 2}px)`],
    [ox, oy + d, d, h, D, H, `rotateY(-90deg) translateZ(${(W * U) / 2}px)`],
    [ox + d + w, oy + d, d, h, D, H, `rotateY(90deg) translateZ(${(W * U) / 2}px)`],
    [ox + d, oy, w, d, W, D, `rotateX(90deg) translateZ(${(H * U) / 2}px)`],
    [ox + d + w, oy, w, d, W, D, `rotateX(-90deg) translateZ(${(H * U) / 2}px)`]
  ]
  let n = 0
  faces.forEach(([sx, sy, fw, fh, sw, sh, tr], i) => {
    const url = faceURL(img, sx, sy, fw, fh, overlay, SHADE[i]!)
    if (!url) return
    const f = document.createElement('div')
    f.className = 'face'
    f.style.width = sw * U + 'px'; f.style.height = sh * U + 'px'
    f.style.left = (-sw * U) / 2 + 'px'; f.style.top = (-sh * U) / 2 + 'px'
    f.style.backgroundImage = `url(${url})`
    f.style.transform = tr
    part.appendChild(f); n++
  })
  if (n) root.appendChild(part)
}

export function buildModel(root: HTMLElement, img: Img, slim: boolean): void {
  root.innerHTML = ''
  for (const p of PARTS) addPart(root, img, p, 0, false, slim)
  for (const p of OVERLAYS) addPart(root, img, p, 0.5, true, slim)
}

/** Лёгкая «живая» поза: руки и ноги качаются в противофазе, голова чуть поворачивается, тело «дышит». */
export function animateModel(model: HTMLElement, t: number): void {
  const ph = t * 0.0016; const sw = Math.sin(ph); const bob = Math.sin(ph * 2) * 0.7
  const rot: Record<string, [string, number]> = { ra: ['X', sw * 9], la: ['X', -sw * 9], rl: ['X', -sw * 6], ll: ['X', sw * 6], head: ['Y', Math.sin(ph * 0.5) * 9], body: ['X', 0] }
  for (const el of Array.from(model.children) as HTMLElement[]) {
    const r = rot[el.dataset['k'] ?? '']
    if (!r) continue
    const legs = el.dataset['k'] === 'rl' || el.dataset['k'] === 'll'
    el.style.transform = `translate3d(${el.dataset['cx']}px, ${Number(el.dataset['cy']) + (legs ? 0 : bob)}px, 0) rotate${r[0]}(${r[1]}deg)`
  }
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => { const img = new Image(); img.onload = () => resolve(img); img.onerror = () => reject(new Error('Не удалось прочитать скин')); img.src = src })
}

/** Миниатюра: лицо с наложенным слоем волос (для списков). */
export async function skinHead(src: string | null, size = 48): Promise<string> {
  const img = normalizeSkin(await loadImage(src ?? defaultSkin()))
  const cv = document.createElement('canvas'); cv.width = cv.height = size
  const x = cv.getContext('2d')!
  x.imageSmoothingEnabled = false
  x.drawImage(img, 8, 8, 8, 8, 0, 0, size, size); x.drawImage(img, 40, 8, 8, 8, 0, 0, size, size)
  return cv.toDataURL()
}
