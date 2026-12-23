import { describe, expect, it } from 'vitest'
import { cpuPercent, sample } from '../src/main/engine/procstat'

describe('замер процесса', () => {
  it('загрузка ЦП считается от всех ядер и ограничена 0–100', () => {
    expect(cpuPercent({ wsBytes: 0, cpuMs: 0, at: 0 }, { wsBytes: 0, cpuMs: 2000, at: 4000 }, 4)).toBe(13)
    expect(cpuPercent({ wsBytes: 0, cpuMs: 0, at: 0 }, { wsBytes: 0, cpuMs: 99999, at: 1000 }, 2)).toBe(100)
    expect(cpuPercent({ wsBytes: 0, cpuMs: 5, at: 100 }, { wsBytes: 0, cpuMs: 5, at: 100 }, 2)).toBe(0)
  })
  it.skipIf(process.platform !== 'win32')('sample читает память своего процесса и не ломается на чужом номере', async () => {
    const s = await sample(process.pid)
    expect(s?.wsBytes).toBeGreaterThan(10_000_000)
    expect(await sample(999999)).toBeNull()
    expect(await sample(-1)).toBeNull()
  }, 30_000) // запуск PowerShell под нагрузкой бывает долгим
})
