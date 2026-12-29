// Описание релиза из журнала изменений: node tools/release-notes.mjs <файл установщика>. Нужен Node 22.18+ (читает .ts напрямую).
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { CHANGELOG } from '../src/renderer/src/changelog.ts'

const { version } = JSON.parse(fs.readFileSync(new URL('../../rust/tauri.conf.json', import.meta.url), 'utf8'))
const entry = CHANGELOG.find(c => c.version === version)
if (!entry) { console.error(`В changelog.ts нет записи для версии ${version}`); process.exit(1) }
const lines = [...entry.added, ...entry.improved, ...entry.fixed].map(t => `- ${t}`)
const file = process.argv[2]
if (file) lines.push('', `SHA-256 \`${path.basename(file)}\`:`, '```', createHash('sha256').update(fs.readFileSync(file)).digest('hex'), '```')
lines.push('', 'NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.')
console.log(lines.join('\n'))
