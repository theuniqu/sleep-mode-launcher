param([Parameter(Mandatory)][string]$GameRoot,[Parameter(Mandatory)][string]$Jdk25)
$ErrorActionPreference = 'Stop'
foreach ($target in @(@('26.3','26'),@('26.4.1','264'))) {
    $mc, $tag = $target
    $src = Join-Path $PSScriptRoot "fabric$tag/src/main"
    $bin = Join-Path $PSScriptRoot "fabric$tag/build/$([guid]::NewGuid().ToString('N'))"
    $client = Join-Path $GameRoot "versions/$mc/$mc.jar"
    if (!(Test-Path -LiteralPath $client)) {throw "Missing $client"}
    $cp = (@($client)+(Get-ChildItem (Join-Path $GameRoot 'libraries') -Recurse -Filter '*.jar' | ForEach-Object FullName)) -join ';'
    $files = Get-ChildItem (Join-Path $src 'java') -Recurse -Filter '*.java' | ForEach-Object FullName
    New-Item -ItemType Directory -Force -Path $bin | Out-Null
    $argsPath = "$bin.args"
    $argLines = @('-proc:none','-encoding','UTF-8','-cp',$cp,'-d',$bin) + @($files)
    $lines = $argLines | ForEach-Object { '"' + $_.Replace('\','/') + '"' }
    [IO.File]::WriteAllLines($argsPath, [string[]]$lines, [Text.UTF8Encoding]::new($false))
    & (Join-Path $Jdk25 'bin/javac.exe') "@$argsPath"
    if ($LASTEXITCODE) {throw "Compile failed for $mc"}
    & (Join-Path $Jdk25 'bin/jar.exe') cf (Join-Path $PSScriptRoot "$tag.jar") -C $bin . -C (Join-Path $src 'resources') .
    if ($LASTEXITCODE) {throw "Cannot package $mc"}
}
