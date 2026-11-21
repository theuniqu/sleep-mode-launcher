// Запуск .cmd-скрипта без окна и вне процесса лаунчера (скрипт должен пережить его выход).
// detached + cmd.exe даёт видимую консоль, а без detached скрипт может умереть вместе с лаунчером.
// wscript — оконное приложение без консоли: он запускает cmd скрытно и сразу выходит.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

export function runHidden(cmdFile: string): void {
  const direct = (): void => { spawn('cmd.exe', ['/c', cmdFile], { stdio: 'ignore', windowsHide: true }).unref() }
  try {
    const vbs = path.join(path.dirname(cmdFile), path.basename(cmdFile, path.extname(cmdFile)) + '.vbs')
    fs.writeFileSync(vbs, `CreateObject("WScript.Shell").Run "cmd.exe /c ""${cmdFile}""", 0, False\r\n`)
    const p = spawn('wscript.exe', ['//B', '//Nologo', vbs], { detached: true, stdio: 'ignore', windowsHide: true })
    p.on('error', direct) // WSH отключён политикой — запускаем напрямую
    p.unref()
  } catch { direct() }
}
