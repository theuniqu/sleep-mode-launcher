import { describe, expect, it } from 'vitest'
import { isFestive, newYearLabel } from '../src/shared/festive'

const d = (y: number, m: number, day: number) => new Date(y, m - 1, day, 23, 30)
describe('новогоднее оформление', () => {
  it('в режиме «Авто» работает с 1 декабря по 14 января', () => {
    expect([d(2026, 11, 30), d(2026, 12, 1), d(2026, 12, 31), d(2027, 1, 14), d(2027, 1, 15), d(2027, 7, 1)].map(x => isFestive('auto', x))).toEqual([false, true, true, true, false, false])
    expect(isFestive(undefined, d(2026, 12, 26))).toBe(true) // настройки старой версии
  })
  it('ручной выбор важнее даты', () => { expect(isFestive('on', d(2027, 7, 1))).toBe(true); expect(isFestive('off', d(2026, 12, 31))).toBe(false) })
  it('считает дни до праздника', () => {
    expect([1, 11, 21, 26, 28, 30, 31].map(x => newYearLabel(d(2026, 12, x)))).toEqual(['До Нового года 31 день', 'До Нового года 21 день', 'До Нового года 11 дней', 'До Нового года 6 дней', 'До Нового года 4 дня', 'До Нового года 2 дня', 'Новый год уже завтра'])
    expect(newYearLabel(d(2027, 1, 3))).toBe('С Новым 2027 годом!'); expect(newYearLabel(d(2027, 7, 1))).toBeNull()
  })
})
