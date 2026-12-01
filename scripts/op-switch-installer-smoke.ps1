$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot -Parent
$testId = [guid]::NewGuid().ToString('N').Substring(0, 12)
$product = "OP Switch Installer Smoke $testId"
$bundle = "io.opswitch.installer-smoke.$testId"
$tempRoot = Join-Path $env:LOCALAPPDATA "Temp\opencode\opswitch-installer-$testId"
$install = Join-Path $tempRoot 'installed'
$setup = Join-Path $tempRoot 'op-switch-smoke-setup.exe'
$productKey = "HKCU:\Software\opswitch\$product"
$uninstallKey = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$product"
$localData = Join-Path $env:LOCALAPPDATA $bundle
$roamingData = Join-Path $env:APPDATA $bundle
$shortcut = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\$product.lnk"
$desktopShortcut = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) "$product.lnk"
$shellBefore = @(Get-Process explorer -ErrorAction SilentlyContinue | ForEach-Object { "{0}:{1}" -f $_.Id, $_.StartTime.Ticks } | Sort-Object)
$activityStart = Get-Date

New-Item -ItemType Directory $tempRoot | Out-Null
try {
    $scriptPath = Join-Path $repo 'src-tauri\target\release\nsis\x64\installer.nsi'
    $script = Get-Content -LiteralPath $scriptPath -Raw -Encoding UTF8
    if ($script -match '(?i)RmShutdown|RestartManager_|TerminateProcess|taskkill') { throw 'NSIS template includes process termination' }
    $script = $script -replace '(?m)^!define PRODUCT "[^"]+"', ('!define PRODUCT "{0}"' -f $product)
    $script = $script -replace '(?m)^!define BUNDLE "[^"]+"', ('!define BUNDLE "{0}"' -f $bundle)
    $script = $script -replace '(?m)^OutFile "[^"]+"', ('OutFile "{0}"' -f $setup)
    $testScript = Join-Path $tempRoot 'installer.nsi'
    Set-Content -LiteralPath $testScript -Value $script -Encoding utf8BOM

    $nsis = Join-Path $env:LOCALAPPDATA 'tauri\NSIS\makensis.exe'
    & $nsis '/V2' $testScript
    if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $setup)) { throw 'Could not compile the isolated installer' }

    $result = Start-Process $setup -ArgumentList '/S', '/NODESKTOPSHORTCUT', "/D=$install" -Wait -PassThru
    if ($result.ExitCode -ne 0 -or (Test-Path -LiteralPath $desktopShortcut)) { throw 'Install ignored desktop shortcut opt-out' }
    $result = Start-Process $setup -ArgumentList '/S' -Wait -PassThru
    if ($result.ExitCode -ne 0) { throw "Install failed ($($result.ExitCode))" }
    $exe = Join-Path $install 'op-switch.exe'
    $uninstall = Join-Path $install 'uninstall.exe'
    foreach ($path in $exe, $productKey, $uninstallKey, $shortcut, $desktopShortcut) {
        if (!(Test-Path -LiteralPath $path)) { throw "Installation did not create $path" }
    }
    $target = (New-Object -ComObject WScript.Shell).CreateShortcut($desktopShortcut).TargetPath
    if ($target -ne $exe) { throw "Desktop shortcut points to $target instead of $exe" }

    $handle = [IO.File]::Open($exe, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::None)
    try {
        # Run the uninstaller directly so NSIS does not return the temporary launcher exit code.
        $result = Start-Process $uninstall -ArgumentList '/S', '/PURGEDATA', "_?=$install" -Wait -PassThru
        if ($result.ExitCode -ne 2 -or !(Test-Path $uninstallKey) -or !(Test-Path $exe)) { throw "Uninstall failed to stop on the locked executable ($($result.ExitCode))" }
    } finally {
        $handle.Dispose()
    }

    foreach ($data in $localData, $roamingData) {
        New-Item -ItemType Directory -Path $data | Out-Null
        Set-Content -LiteralPath (Join-Path $data 'fixture.txt') -Value 'isolated smoke fixture'
    }
    $result = Start-Process $uninstall -ArgumentList '/S', '/PURGEDATA' -Wait -PassThru
    if ($result.ExitCode -ne 0) { throw "Uninstall failed ($($result.ExitCode))" }
    foreach ($path in $install, $shortcut, $desktopShortcut, $productKey, $uninstallKey, $localData, $roamingData) {
        if (Test-Path -LiteralPath $path) { throw "Uninstall left $path" }
    }
    $shellAfter = @(Get-Process explorer -ErrorAction SilentlyContinue | ForEach-Object { "{0}:{1}" -f $_.Id, $_.StartTime.Ticks } | Sort-Object)
    if (($shellBefore -join ',') -ne ($shellAfter -join ',')) { throw 'Explorer process changed during the smoke test' }
    $restartEvents = @(Get-WinEvent -FilterHashtable @{ LogName = 'Application'; ProviderName = 'Microsoft-Windows-RestartManager'; Id = 10002; StartTime = $activityStart } -ErrorAction SilentlyContinue)
    if ($restartEvents | Where-Object Message -match '(?i)explorer\.exe') { throw 'Restart Manager attempted to close Explorer' }
    'Isolated installation, desktop shortcut defaults and opt-out, locked-executable handling, cleanup, and Explorer checks passed.'
} finally {
    $testUninstaller = Join-Path $install 'uninstall.exe'
    if (Test-Path -LiteralPath $testUninstaller) {
        Start-Process $testUninstaller -ArgumentList '/S', '/PURGEDATA' -Wait
    }
    if (!(Test-Path -LiteralPath $testUninstaller) -and (Test-Path -LiteralPath $tempRoot)) {
        Remove-Item -LiteralPath $tempRoot -Recurse
    }
}
