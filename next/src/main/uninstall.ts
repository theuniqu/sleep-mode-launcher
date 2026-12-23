// Полное удаление лаунчера: программа, ярлыки, запись в «Установке и удалении программ»,
// а при wipe — все данные (сборки, миры, настройки, кэши, временные файлы).
// Файлы удаляет скрытый .cmd-скрипт уже после выхода процесса, иначе часть из них занята.
import { app } from 'electron'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { runHidden } from './hidden'

/** Папки и файлы, которые лаунчер создаёт в каталоге игры. Если каталог игры свой (например, общий),
 *  удаляются только они, а сам каталог — лишь когда в нём больше ничего не осталось. */
export const GAME_ITEMS = ['instances', 'versions', 'libraries', 'assets', 'runtimes', 'cache', 'last-crash.txt']

export interface UninstallPlan { pid: number; installDir: string | null; wipe: boolean; userData: string; gameDir: string | null; localAppData: string; appData: string; temp: string }

/** Текст скрипта удаления. Отдельной функцией, чтобы проверять его тестом. */
export function uninstallScript(p: UninstallPlan): string {
  const q = (s: string): string => `"${s}"`
  const rd = (d: string): string => `if exist ${q(d)} rmdir /s /q ${q(d)}`
  const sys = (exe: string): string => `"%SystemRoot%\\System32\\${exe}"` // полный путь: в PATH может оказаться чужой find.exe (Git)
  const L = ['@echo off', 'chcp 65001 >nul',
    // ждём, пока лаунчер полностью закроется (до ~30 с)
    'set n=0', ':wait', `${sys('tasklist.exe')} /fi "PID eq ${p.pid}" /nh 2>nul | ${sys('find.exe')} "${p.pid}" >nul`,
    `if not errorlevel 1 if %n% lss 30 (set /a n+=1 & ${sys('ping.exe')} 127.0.0.1 -n 2 >nul & goto wait)`]
  if (p.installDir) L.push(rd(p.installDir))
  if (p.wipe) {
    if (p.gameDir) {
      for (const it of GAME_ITEMS) L.push(path.extname(it) ? `del /f /q ${q(path.join(p.gameDir, it))} 2>nul` : rd(path.join(p.gameDir, it)))
      L.push(`rmdir ${q(p.gameDir)} 2>nul`)
    }
    L.push(rd(p.userData),
      rd(path.join(p.localAppData, 'sleep-mode-launcher-updater')),
      rd(path.join(p.appData, 'sleep-mode-setup')),
      rd(path.join(p.localAppData, 'sleep-mode-setup')),
      `del /f /q ${q(path.join(p.temp, 'Sleep.Mode.Launcher-Setup-*.exe'))} 2>nul`,
      `del /f /q ${q(path.join(p.temp, 'sml-*'))} 2>nul`,
      `for /d %%d in (${q(path.join(p.temp, 'sml-*'))}) do rmdir /s /q "%%d"`)
  }
  L.push('del /f /q "%~dpn0.vbs" 2>nul', '(goto) 2>nul & del /f /q "%~f0"')
  return L.join('\r\n') + '\r\n'
}

/** Убирает ярлыки и запись в списке программ, запускает скрипт удаления. Процесс после этого нужно завершить. */
export async function startUninstall(wipe: boolean, customGameDir: string | null): Promise<void> {
  const appData = process.env['APPDATA'] ?? path.join(os.homedir(), 'AppData', 'Roaming')
  const localAppData = process.env['LOCALAPPDATA'] ?? path.join(os.homedir(), 'AppData', 'Local')
  const links = [path.join(app.getPath('desktop'), 'Sleep Mode Launcher.lnk'), path.join(os.homedir(), 'Desktop', 'Sleep Mode Launcher.lnk'),
    path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Sleep Mode Launcher.lnk')]
  for (const l of links) { try { fs.unlinkSync(l) } catch { /* ярлыка нет */ } }
  try { fs.rmSync(path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Sleep Mode Launcher'), { recursive: true, force: true }) } catch { /* папки нет */ }
  try { app.setLoginItemSettings({ openAtLogin: false }) } catch { /* автозапуск не включён */ }
  const keys = await new Promise<string>(res => execFile('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall', '/s', '/f', 'Sleep Mode Launcher', '/d'], { windowsHide: true }, (_e, so) => res(String(so ?? ''))))
  await Promise.all([...keys.matchAll(/^(HKEY_CURRENT_USER\\.+)$/gm)].map(m => new Promise(res => execFile('reg', ['delete', m[1]!.trim(), '/f'], { windowsHide: true }, res))))
  const script = path.join(os.tmpdir(), `sleepmode-uninstall-${process.pid}.cmd`)
  fs.writeFileSync(script, uninstallScript({ pid: process.pid, installDir: app.isPackaged ? path.dirname(process.execPath) : null, wipe,
    userData: app.getPath('userData'), gameDir: customGameDir, localAppData, appData, temp: os.tmpdir() }))
  runHidden(script)
}
