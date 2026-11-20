// Перенос данных с нынешней версии лаунчера (2.x): сборки хранили версию игры в поле `version`, новая версия читает `mc`.
// Принципы: оригиналы один раз копируются в backup-before-3.0, преобразование обратимо (старые поля остаются), повторный запуск безопасен.
import fs from 'node:fs'
import path from 'node:path'

const FILES = ['instances.json', 'settings.json', 'accounts.json', 'skins.json']
const LOADERS = new Set(['vanilla', 'fabric', 'quilt', 'forge', 'neoforge'])
export const BACKUP_DIR = 'backup-before-3.0'

type Raw = Record<string, unknown>
const isObj = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Приводит запись сборки к новому формату. Возвращает null для мусора, который нельзя спасти. */
export function migrateInstance(raw: unknown): { value: Raw; changed: boolean } | null {
  if (!isObj(raw) || typeof raw['id'] !== 'string' || !raw['id']) return null
  const v: Raw = { ...raw }
  let changed = false
  if (typeof v['mc'] !== 'string' || !v['mc']) {
    if (typeof v['version'] !== 'string' || !v['version']) return null // без версии игры сборку не запустить
    v['mc'] = v['version']; changed = true
  }
  if (typeof v['name'] !== 'string' || !v['name']) { v['name'] = String(v['id']).slice(0, 8); changed = true }
  if (typeof v['loader'] !== 'string' || !LOADERS.has(v['loader'])) { v['loader'] = 'vanilla'; changed = true }
  if (typeof v['created'] !== 'number') { v['created'] = Date.now(); changed = true }
  if (typeof v['playedMs'] !== 'number') { v['playedMs'] = 0; changed = true }
  if (v['lastPlayed'] === undefined) { v['lastPlayed'] = null; changed = true }
  return { value: v, changed }
}

export interface MigrateResult { migrated: number; dropped: number; backedUp: boolean }

/** Переносит данные в папке userData. Ничего не делает, если сборок в старом формате нет. */
export function migrateData(dir: string): MigrateResult {
  const res: MigrateResult = { migrated: 0, dropped: 0, backedUp: false }
  const file = path.join(dir, 'instances.json')
  let text: string
  try { text = fs.readFileSync(file, 'utf8') } catch { return res }
  let list: unknown
  try { list = JSON.parse(text) } catch { return res } // повреждённый файл не трогаем: его обработает хранилище
  if (!Array.isArray(list)) return res
  const out: Raw[] = []
  for (const item of list) {
    const m = migrateInstance(item)
    if (!m) { res.dropped++; continue }
    if (m.changed) res.migrated++
    out.push(m.value)
  }
  if (!res.migrated && !res.dropped) return res
  const backup = path.join(dir, BACKUP_DIR)
  if (!fs.existsSync(backup)) {
    fs.mkdirSync(backup, { recursive: true })
    for (const f of FILES) { try { fs.copyFileSync(path.join(dir, f), path.join(backup, f)) } catch { /* файла нет */ } }
    res.backedUp = true
  }
  const tmp = file + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(out, null, 2))
  fs.renameSync(tmp, file)
  return res
}
