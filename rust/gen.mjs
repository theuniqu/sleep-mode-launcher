// Настройки по умолчанию берутся из общего контракта, чтобы не расходиться с версией на Electron: node gen.mjs
import fs from 'node:fs'
import { DEFAULT_SETTINGS } from '../next/src/shared/ipc.ts'
fs.writeFileSync(new URL('./src/defaults.json', import.meta.url), JSON.stringify(DEFAULT_SETTINGS, null, 2) + '\n')
