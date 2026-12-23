// Проверка модов на вредоносное поведение: эвристика по тексту внутри .class-файлов. Это не антивирус:
// ищет то, чем опасны вредоносные моды (кража токенов и паролей, майнеры, скрытая загрузка программ).
import fs from 'node:fs'
import path from 'node:path'
import AdmZip from 'adm-zip'
import type { ScanLevel, ScanRow } from '@shared/ipc'
import { modsDir } from './mods'

interface Rule { level: Exclude<ScanLevel, 'ok'>; reason: string; test: (s: string) => boolean }
const has = (s: string, ...needles: string[]) => needles.every(n => s.includes(n))
const any = (s: string, ...needles: string[]) => needles.some(n => s.includes(n))

/** Правила применяются к склейке строк одного .class-файла (в нижнем регистре). */
const RULES: Rule[] = [
  { level: 'danger', reason: 'отправляет данные на Discord-вебхук', test: s => any(s, 'discord.com/api/webhooks', 'discordapp.com/api/webhooks') },
  { level: 'danger', reason: 'ищет токены Discord на компьютере', test: s => has(s, 'leveldb') && any(s, 'discord', 'discordcanary', 'discordptb') },
  { level: 'danger', reason: 'читает пароли и куки из браузеров', test: s => any(s, 'login data', 'cookies.sqlite', 'logins.json') && any(s, 'chrome', 'firefox', 'yandex', 'opera', 'user data') },
  { level: 'danger', reason: 'читает сохранённые входы Minecraft и других лаунчеров', test: s => any(s, 'launcher_accounts', 'launcher_profiles.json', 'usercache.json') && any(s, 'accesstoken', 'webhook', 'http') },
  { level: 'danger', reason: 'майнер криптовалюты', test: s => any(s, 'stratum+tcp', 'xmrig', 'cryptonight') },
  { level: 'warn', reason: 'запускает внешние программы (cmd/PowerShell/exe)', test: s => any(s, 'java/lang/processbuilder', 'runtime.exec', 'java/lang/runtime') && any(s, 'powershell', 'cmd.exe', 'wscript', 'mshta', 'certutil', 'bitsadmin') },
  { level: 'warn', reason: 'скачивает и запускает код из интернета', test: s => has(s, 'urlclassloader') && any(s, 'http://', 'https://') },
  { level: 'warn', reason: 'качает файлы с paste-сервисов или чужих хостингов и исполняет их', test: s => any(s, 'pastebin.com/raw', 'hastebin.com/raw', 'transfer.sh', 'anonfiles', 'cdn.discordapp.com/attachments') && any(s, 'defineclass', 'processbuilder', 'runtime.exec', 'urlclassloader') },
  { level: 'warn', reason: 'прячется: меняет автозапуск Windows', test: s => any(s, 'currentversion\\run', 'currentversion/run', 'startup\\', 'schtasks') }
]

const MAX_CLASS = 3 * 1024 * 1024
const MAX_CLASSES = 6000

/** Печатные строки из байтов (UTF-8 константы класса и ASCII), нижний регистр. */
function stringsOf(buf: Buffer): string {
  return buf.toString('latin1').replace(/[^\x20-\x7e\\/]+/g, ' ').toLowerCase()
}

export function scanJar(file: string): { level: ScanLevel; reasons: string[] } {
  const zip = new AdmZip(file)
  const found = new Map<string, ScanLevel>()
  let seen = 0
  for (const e of zip.getEntries()) {
    if (e.isDirectory || !e.entryName.endsWith('.class') || e.header.size > MAX_CLASS) continue
    if (++seen > MAX_CLASSES) break
    const s = stringsOf(e.getData())
    for (const r of RULES) if (!found.has(r.reason) && r.test(s)) found.set(r.reason, r.level)
  }
  const reasons = [...found.keys()]
  const level: ScanLevel = [...found.values()].includes('danger') ? 'danger' : reasons.length ? 'warn' : 'ok'
  return { level, reasons }
}

/** Проверяет все моды сборки (включая отключённые). Прогресс сообщается по одному файлу. */
export async function scan(root: string, instId: string, onFile?: (done: number, total: number) => void): Promise<ScanRow[]> {
  const dir = modsDir(root, instId)
  if (!fs.existsSync(dir)) return []
  const files = fs.readdirSync(dir).filter(n => /\.jar(\.disabled)?$/i.test(n))
  const rows: ScanRow[] = []
  let i = 0
  for (const f of files) {
    try { rows.push({ file: f, ...scanJar(path.join(dir, f)) }) } catch { rows.push({ file: f, level: 'warn', reasons: ['файл повреждён или не читается как архив'] }) }
    onFile?.(++i, files.length)
    await new Promise(r => setImmediate(r)) // не держим главный процесс
  }
  return rows
}
