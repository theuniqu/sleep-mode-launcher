# Установка, замена старой версии, обновление и удаление. Работает с установщиком под тестовым именем,
# поэтому настоящий лаунчер не затрагивает: npx @tauri-apps/cli@2 build --config bench/test-name.json
param([string]$Setup, [string]$Base, [string]$Name = 'SML Test')
if ($Name -eq 'Sleep Mode Launcher') { throw 'Только под тестовым именем' }
$bad = 0
function Test-That($what, $ok) { if (-not $ok) { $script:bad++ }; Write-Output ("{0} {1}" -f $(if ($ok) { 'OK  ' } else { 'СБОЙ' }), $what) }
$un = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall'
$old = Join-Path $env:APPDATA $Name; $user = Join-Path $Base 'данные'; $dir = Join-Path $Base "Своя папка\$Name"
$desk = Join-Path ([Environment]::GetFolderPath('Desktop')) "$Name.lnk"; $menu = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\$Name.lnk"
function Get-App { @(Get-Process -Name $Name -ErrorAction SilentlyContinue) }
function Wait-For($sec, [scriptblock]$f) { for ($i = 0; $i -lt $sec * 4; $i++) { if (& $f) { return $true }; Start-Sleep -Milliseconds 250 }; $false }
function Stop-App { Get-App | Stop-Process -Force -ErrorAction SilentlyContinue; Start-Sleep -Milliseconds 800 }
function Install($params) { $p = Start-Process $Setup -ArgumentList $params -PassThru; $null = $p.Handle; if (-not $p.WaitForExit(60000)) { return 'завис' }; $p.ExitCode } # -Wait ждал бы и открытый лаунчер
$env:SML_USERDATA = $user; $env:SML_OLDDATA = $old
try {
  # старая версия: запущенная программа, её файлы, файл игрока рядом, запись в реестре и данные
  New-Item -ItemType Directory -Force "$dir\resources", "$dir\locales", "$old\game\instances\abc\mods" | Out-Null
  Copy-Item "$env:SystemRoot\System32\PING.EXE" "$dir\$Name.exe"
  'x' | Out-File "$dir\resources\app.asar"; 'x' | Out-File "$dir\ffmpeg.dll"; 'моё' | Out-File "$dir\заметка.txt" -Encoding utf8
  [IO.File]::WriteAllText("$old\settings.json", '{"discordRpc":false,"autoSkinMod":false,"selectedInstance":"abc"}')
  [IO.File]::WriteAllText("$old\instances.json", '[{"id":"abc","name":"Старый мир","mc":"1.21.1","loader":"fabric","created":1,"lastPlayed":null,"playedMs":5}]')
  New-Item -Force "$un\sml-test-guid" | Out-Null
  Set-ItemProperty "$un\sml-test-guid" DisplayName $Name; Set-ItemProperty "$un\sml-test-guid" InstallLocation $dir
  $ping = Start-Process "$dir\$Name.exe" -ArgumentList '-n 300 127.0.0.1' -WindowStyle Hidden -PassThru
  Write-Output '--- обновление со старой версии: /S --updated --force-run'
  $code = Install '/S', '--updated', '--force-run'
  Test-That "установщик закончил без ошибки ($code)" ($code -eq 0)
  Test-That 'старая программа закрыта' $ping.HasExited
  Test-That 'новая программа в той же папке' ((Get-Item "$dir\$Name.exe").Length -gt 5MB)
  Test-That 'файлы Electron убраны' (-not (Test-Path "$dir\resources") -and -not (Test-Path "$dir\ffmpeg.dll"))
  Test-That 'файл игрока рядом цел' (Test-Path "$dir\заметка.txt")
  Test-That 'одна запись в списке программ' (-not (Test-Path "$un\sml-test-guid") -and (Test-Path "$un\$Name"))
  Test-That "версия: $((Get-ItemProperty "$un\$Name").DisplayVersion)" ((Get-ItemProperty "$un\$Name").InstallLocation -match [regex]::Escape($dir))
  Test-That 'лаунчер сам открылся' (Wait-For 15 { (Get-App).Count -gt 0 })
  Test-That 'сборка перенесена' (Wait-For 15 { (Test-Path "$user\instances.json") -and (Get-Content "$user\instances.json" -Raw -Encoding UTF8) -match 'Старый мир' })
  Test-That 'старые данные на месте' (Test-Path "$old\game\instances\abc\mods")
  Test-That 'отметка о замене' (Test-Path "$old\replaced-by-rust")
  Write-Output '--- обновление новой версии: /S /UPDATE /R'
  $was = (Get-App | Select-Object -First 1).Id
  $code = Install '/S', '/UPDATE', '/R'
  Test-That "обновилась ($code) и открылась заново" ($code -eq 0 -and (Wait-For 15 { $a = Get-App; $a.Count -gt 0 -and $a.Id -notcontains $was }))
  Test-That 'папка прежняя' ((Get-App | Select-Object -First 1).Path -eq "$dir\$Name.exe")
  Test-That 'сборка цела' ((Get-Content "$user\instances.json" -Raw -Encoding UTF8) -match 'Старый мир')
  Write-Output '--- удаление'
  Stop-App
  Start-Process "$dir\uninstall.exe" -ArgumentList '/S' -Wait
  Test-That 'программа удалена' (Wait-For 15 { -not (Test-Path "$dir\$Name.exe") -and -not (Test-Path "$dir\uninstall.exe") })
  Test-That 'запись в списке программ убрана' (Wait-For 5 { -not (Test-Path "$un\$Name") })
  Test-That 'данные и файл игрока остались' ((Test-Path "$user\instances.json") -and (Test-Path "$old\game\instances\abc") -and (Test-Path "$dir\заметка.txt"))
  Write-Output '--- установка с нуля'
  $new = Join-Path $Base 'с нуля'
  $code = Install '/S', "/D=$new"
  Test-That "поставилась ($code)" (($code -eq 0) -and (Test-Path "$new\$Name.exe"))
  Test-That 'ярлыки на рабочем столе и в «Пуске»' ((Test-Path $desk) -and (Test-Path $menu))
  Stop-App
  Start-Process "$new\uninstall.exe" -ArgumentList '/S' -Wait
  Test-That 'удалилась вместе с ярлыками' (Wait-For 15 { -not (Test-Path "$new\$Name.exe") -and -not (Test-Path $desk) -and -not (Test-Path $menu) })
} finally {
  Stop-App
  if ($ping -and -not $ping.HasExited) { $ping.Kill() }
  Remove-Item "$un\sml-test-guid", "$un\$Name", "HKCU:\Software\Sleep Mode\$Name" -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item $old, $Base -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item $desk, $menu -Force -ErrorAction SilentlyContinue
}
if ($bad) { Write-Output "Сбоев: $bad"; exit 1 }; Write-Output 'Всё работает'
