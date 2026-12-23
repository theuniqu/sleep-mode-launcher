import { describe, expect, it, vi } from 'vitest'
vi.mock('electron', () => ({ app: {} }))
import { GAME_ITEMS, uninstallScript } from '../src/main/uninstall'

const base = { pid: 4242, installDir: 'C:\\U\\Local\\Programs\\Sleep Mode Launcher', userData: 'C:\\U\\Roaming\\Sleep Mode Launcher', gameDir: null, localAppData: 'C:\\U\\Local', appData: 'C:\\U\\Roaming', temp: 'C:\\U\\Temp' }

describe('uninstallScript', () => {
  it('без wipe удаляет только программу', () => {
    const s = uninstallScript({ ...base, wipe: false })
    expect(s).toContain('rmdir /s /q "C:\\U\\Local\\Programs\\Sleep Mode Launcher"')
    expect(s).not.toContain('Roaming\\Sleep Mode Launcher')
    expect(s).toContain('PID eq 4242')
  })
  it('с wipe удаляет данные, кэш обновлений и временные файлы', () => {
    const s = uninstallScript({ ...base, wipe: true })
    for (const d of ['C:\\U\\Roaming\\Sleep Mode Launcher', 'C:\\U\\Local\\sleep-mode-launcher-updater', 'C:\\U\\Roaming\\sleep-mode-setup']) expect(s).toContain(`rmdir /s /q "${d}"`)
    expect(s).toContain('C:\\U\\Temp\\sml-*')
  })
  it('свой каталог игры: только папки лаунчера, сам каталог — лишь пустой', () => {
    const s = uninstallScript({ ...base, wipe: true, gameDir: 'D:\\Games\\mc' })
    for (const x of GAME_ITEMS) expect(s).toContain('D:\\Games\\mc\\' + x)
    expect(s).not.toContain('rmdir /s /q "D:\\Games\\mc"')
    expect(s).toContain('rmdir "D:\\Games\\mc" 2>nul')
  })
  it('в режиме разработки не трогает папку программы', () => {
    expect(uninstallScript({ ...base, wipe: false, installDir: null })).not.toContain('Programs')
  })
})
