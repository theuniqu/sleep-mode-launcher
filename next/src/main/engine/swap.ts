// Скрипт быстрой подмены app.asar (чистая функция, без Electron — удобно тестировать).
/** Готовый .cmd: ждёт выхода приложения, подменяет resources\app.asar и сразу открывает лаунчер (около секунды). */
export function buildSwapScript(cur: string, next: string, exe: string): string {
  return ['@echo off', 'set N=0', ':wait',
    `move /y "${cur}" "${cur}.old" >nul 2>&1`, 'if errorlevel 1 (', '  set /a N+=1', '  if %N% lss 80 (', '    ping 192.0.2.1 -n 1 -w 120 >nul', '    goto wait', '  )', '  goto fail', ')',
    `copy /y "${next}" "${cur}" >nul`, `if errorlevel 1 (move /y "${cur}.old" "${cur}" >nul & goto fail)`, `del "${cur}.old" >nul 2>&1`,
    ':fail', `start "" "${exe}"`, 'exit /b 0', ''].join('\r\n')
}
