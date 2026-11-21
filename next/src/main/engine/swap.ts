// Скрипт быстрой подмены app.asar (чистая функция, без Electron — удобно тестировать).
/**
 * Готовый .cmd: ждёт, пока старый процесс лаунчера действительно завершится (по PID; через 15 с добивает его),
 * подменяет resources\app.asar и открывает лаунчер. Ждать нужно именно выхода процесса: пока он жив, новый экземпляр
 * упирается в запрет второго запуска и тихо закрывается, и после обновления ничего не открывается.
 *
 * Два правила, без которых скрипт у пользователей зависал:
 *  - никаких конвейеров (`a | b`): в консоли, запущенной из приложения, `find` на конце конвейера не завершался;
 *    вывод tasklist пишется во временный файл, а findstr читает этот файл;
 *  - счётчики попыток читаются через !W! / !N! (отложенное раскрытие): %W% внутри блока if раскрывается один раз
 *    при разборе, и лимит ожидания не срабатывал бы никогда.
 */
export function buildSwapScript(cur: string, next: string, exe: string, pid?: number): string {
  const waitExit = pid ? [
    'set W=0', `set "CHK=%TEMP%\\sml-chk-${pid}.txt"`, ':alive',
    `tasklist /FI "PID eq ${pid}" /NH /FO CSV >"%CHK%" 2>nul`,
    `findstr /c:"${pid}" "%CHK%" >nul 2>&1`,
    'if not errorlevel 1 (', '  set /a W+=1', '  if !W! lss 30 (', '    ping 192.0.2.1 -n 1 -w 250 >nul', '    goto alive', '  )',
    `  taskkill /F /PID ${pid} >nul 2>&1`, '  ping 192.0.2.1 -n 1 -w 700 >nul', ')',
    'del "%CHK%" >nul 2>&1'
  ] : []
  return ['@echo off', 'setlocal EnableDelayedExpansion', ...waitExit, 'set N=0', ':wait',
    `move /y "${cur}" "${cur}.old" >nul 2>&1`, 'if errorlevel 1 (', '  set /a N+=1', '  if !N! lss 80 (', '    ping 192.0.2.1 -n 1 -w 120 >nul', '    goto wait', '  )', '  goto fail', ')',
    `copy /y "${next}" "${cur}" >nul`, `if errorlevel 1 (move /y "${cur}.old" "${cur}" >nul & goto fail)`, `del "${cur}.old" >nul 2>&1`,
    ':fail', `start "" "${exe}"`, 'exit /b 0', ''].join('\r\n')
}
