// Скриншоты игры: список по всем сборкам, безопасные пути, удаление. Без зависимостей от Electron.
import fs from 'node:fs'
import path from 'node:path'
import type { ShotEntry } from '@shared/ipc'

const IMG_RE = /\.(png|jpe?g)$/i
const ID_RE = /^[\w-]{1,64}$/
const dirOf = (root: string, instanceId: string): string => path.join(root, 'instances', instanceId, 'screenshots')

/** Все скриншоты (новые первыми); без instanceId — по всем сборкам, включая удалённые. */
export function list(root: string, instanceId?: string): ShotEntry[] {
  const base = path.join(root, 'instances')
  const out: ShotEntry[] = []
  let ids: string[] = []
  try { ids = instanceId ? [instanceId] : fs.readdirSync(base) } catch { return out }
  for (const id of ids) {
    if (!ID_RE.test(id)) continue
    const dir = dirOf(root, id)
    let files: string[] = []
    try { files = fs.readdirSync(dir) } catch { continue }
    for (const file of files) {
      if (!IMG_RE.test(file)) continue
      try {
        const st = fs.statSync(path.join(dir, file))
        if (st.isFile()) out.push({ instanceId: id, file, time: st.mtimeMs, size: st.size })
      } catch { /* файл исчез между чтением каталога и stat */ }
    }
  }
  return out.sort((a, b) => b.time - a.time)
}

/** Путь к скриншоту; имя — только файл-картинка внутри папки screenshots сборки. */
export function resolve(root: string, instanceId: string, file: string): string {
  if (!ID_RE.test(instanceId)) throw new Error('Недопустимый идентификатор')
  if (!IMG_RE.test(file) || /[\\/:*?"<>|]/.test(file) || file.includes('..')) throw new Error('Недопустимое имя файла')
  return path.join(dirOf(root, instanceId), file)
}

export const mime = (file: string): string => (/\.png$/i.test(file) ? 'image/png' : 'image/jpeg')

export function remove(root: string, instanceId: string, file: string): void {
  fs.rmSync(resolve(root, instanceId, file), { force: true })
}
