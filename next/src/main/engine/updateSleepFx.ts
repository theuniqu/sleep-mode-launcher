import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { applyMrPack, type MrPack } from './packs'
import type { Progress } from '@shared/ipc'

const digest = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const previous = new Map([
  ['sleepfx-0.8.2.jar', 'cbafa5b416e2608d2a12702534c304d2a931d075a12ecb921566e622d86150fb'],
  ['sleepfx-0.8.3.jar', 'e4b8356512f980af0afa17e4e29fd8ba8443b621f2986bc414139c0591c50629']
])
const inFlight = new Set<string>()

export async function updateSleepFx(dir: string, pack: MrPack, check: () => void, onProgress: (p: Progress) => void) {
  if (inFlight.has(dir)) throw new Error('Обновление уже идёт')
  const stage = fs.mkdtempSync(path.join(path.dirname(dir), '.sleepfx-'))
  inFlight.add(dir)
  try {
    const result = await applyMrPack(pack, stage, { onProgress })
    check()
    const mods = path.join(dir, 'mods')
    const names = fs.readdirSync(mods)
    const previousName = names.find(name => previous.has(name))
    if (previousName && digest(path.join(mods, previousName)) !== previous.get(previousName))
      throw new Error('Файл изменён вручную: ' + previousName)
    const copies: [string, string][] = []
    for (const sub of ['mods', 'shaderpacks', 'config']) {
      const folder = path.join(dir, sub)
      fs.mkdirSync(folder, { recursive: true })
      if (fs.lstatSync(folder).isSymbolicLink()) throw new Error('Папка является ссылкой: ' + sub)
      for (const file of fs.readdirSync(path.join(stage, sub))) {
        const src = path.join(stage, sub, file)
        const dest = path.join(folder, file)
        if (sub === 'mods') {
          const prefix = file.startsWith('fabric-api-') ? 'fabric-api-' : file.split('-')[0] + '-'
          const other = names.find(n => n.toLowerCase().startsWith(prefix) && n !== file && n !== previousName && /\.jar(\.disabled)?$/i.test(n))
          if (other) throw new Error('Обнаружена другая версия мода: ' + other)
        }
        if (!fs.existsSync(dest)) copies.push([src, dest])
        else if (sub !== 'config' && digest(src) !== digest(dest)) throw new Error('Файл изменён вручную: ' + file)
      }
    }
    const added: string[] = []
    try {
      for (const [src, dest] of copies) {
        fs.copyFileSync(src, dest, fs.constants.COPYFILE_EXCL)
        added.push(dest)
      }
      if (previousName) fs.renameSync(path.join(mods, previousName), path.join(dir, previousName + '.' + Date.now() + '.bak'))
    } catch (error) {
      for (const dest of added) fs.rmSync(dest, { force: true })
      throw error
    }
    return result
  } finally {
    inFlight.delete(dir)
    fs.rmSync(stage, { recursive: true, force: true })
  }
}
