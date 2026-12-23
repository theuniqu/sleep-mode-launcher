import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => '.' }, safeStorage: { isEncryptionAvailable: () => false } }))
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { jsonStore } from '../src/main/store'

const tmp: string[] = []
afterEach(() => { for (const d of tmp.splice(0)) fs.rmSync(d, { recursive: true, force: true }) })

describe('хранилище: чужие записи не затираются', () => {
  it('после правки файла другим процессом read видит новые данные, а не устаревший кэш', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sml-store-')); tmp.push(dir)
    const a = jsonStore<string[]>('x.json', () => [], () => dir)
    expect(a.read()).toEqual([])
    a.write(['one'])
    expect(a.read()).toEqual(['one'])
    await new Promise(r => setTimeout(r, 20))
    fs.writeFileSync(path.join(dir, 'x.json'), JSON.stringify(['one', 'two (другой процесс)']))
    expect(a.read()).toEqual(['one', 'two (другой процесс)'])
  })
})
