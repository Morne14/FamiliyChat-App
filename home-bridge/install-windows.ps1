# Installs the FamilyChat home bridge on a Windows PC that stays on at home.
# Run from inside the home-bridge folder, in PowerShell opened with "Run as administrator":
#     powershell -ExecutionPolicy Bypass -File .\install-windows.ps1
# Safe to run again: updates the code, keeps settings, pairings and keys.
#
# What it does: installs Node.js and Python if missing (winget), copies the bridge to C:\ProgramData\FamilyChatBridge,
# locks that folder to Administrators + SYSTEM, starts the bridge at boot as a hidden background task (restarts itself
# if it crashes), lets it find devices on the home network (Private network only), stops the PC sleeping, and adds the
# familychat-bridge command. Nothing at home is opened to the internet: the bridge only makes outgoing connections.
param(
  [string]$AppDir = "$env:ProgramData\FamilyChatBridge",
  [switch]$NoTask,          # testing: don't register the start-at-boot task, firewall rule or power settings
  [switch]$SkipPrereqs      # testing: don't install Node.js / Python
)
$ErrorActionPreference = 'Stop'
function Say($t) { Write-Host "`n$t" -ForegroundColor Cyan }
function Die($t) { Write-Host "`n$t" -ForegroundColor Red; exit 1 }

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin -and -not $NoTask) { Die 'Open PowerShell with "Run as administrator" and run this again.' }
if (-not (Test-Path .\bridge.js) -or -not (Test-Path .\package.json)) { Die 'Run this from inside the home-bridge folder.' }
$src = (Get-Location).Path
function Refresh-Path { $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User') }

Say '1/7  Node.js (version 20 or newer)'
$nodeOk = $false
try { $nodeOk = [int]((node -v) -replace '^v(\d+).*', '$1') -ge 20 } catch {}
if (-not $nodeOk -and -not $SkipPrereqs) {
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) { Die 'winget is missing: install "App Installer" from the Microsoft Store, or Node.js 22 LTS from nodejs.org, then run this again.' }
  winget install --id OpenJS.NodeJS.LTS -e --silent --accept-package-agreements --accept-source-agreements | Out-Null
  Refresh-Path
}
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { Die 'Node.js did not install. Install Node.js 22 LTS from nodejs.org and run this again.' }
Write-Host "Node $(node -v) at $node"

Say '2/7  Python + tinytuya (for the Smart Life keys)'
$py = $null
foreach ($c in 'py', 'python') { $cmd = Get-Command $c -ErrorAction SilentlyContinue; if ($cmd -and $cmd.Source -notmatch 'WindowsApps') { $py = $cmd.Source; break } }
if (-not $py -and -not $SkipPrereqs) {
  winget install --id Python.Python.3.12 -e --silent --scope machine --accept-package-agreements --accept-source-agreements | Out-Null
  Refresh-Path
  foreach ($c in 'py', 'python') { $cmd = Get-Command $c -ErrorAction SilentlyContinue; if ($cmd -and $cmd.Source -notmatch 'WindowsApps') { $py = $cmd.Source; break } }
}
New-Item -ItemType Directory -Force $AppDir | Out-Null
$venvPy = Join-Path $AppDir 'tinytuya-venv\Scripts\python.exe'
if ($py) {
  if (-not (Test-Path $venvPy)) { & $py -m venv (Join-Path $AppDir 'tinytuya-venv') }
  & $venvPy -m pip install -q --upgrade tinytuya
} else { Write-Host 'Python not found: skipped. Smart Life needs it later (install Python 3.12, then run this again).' -ForegroundColor Yellow }

Say "3/7  Copying the bridge to $AppDir"
# code only: never overwrite settings, pairings or keys that are already there
foreach ($f in 'bridge.js', 'simulator.js', 'package.json', 'package-lock.json', 'HUB-SETUP.md') { if (Test-Path $f) { Copy-Item -Force $f $AppDir } }
foreach ($d in 'drivers', 'tools', 'test') {
  if (Test-Path $d) { $t = Join-Path $AppDir $d; if (Test-Path $t) { Remove-Item -Recurse -Force $t }; Copy-Item -Recurse $d $t }
}
Push-Location $AppDir
try { npm ci --omit=dev --no-audit --no-fund --loglevel=error; if ($LASTEXITCODE) { throw 'npm ci failed' } } finally { Pop-Location }
$envFile = Join-Path $AppDir '.env'
if (-not (Test-Path $envFile)) { New-Item -ItemType File $envFile | Out-Null }
New-Item -ItemType Directory -Force (Join-Path $AppDir 'logs') | Out-Null

Say '4/7  Locking the folder (Administrators and SYSTEM only)'
if (-not $NoTask) {
  # the hub token, alarm code, camera password and device keys live here: ordinary users can't read them
  icacls $AppDir /inheritance:r /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' /T /Q | Out-Null
}

Say '5/7  The background runner'
@'
# Keeps the bridge running: restarts it 5 seconds after a crash. Exit 2 (hub token rejected) or 3 (nothing set up yet)
# means it waits for a fix instead of restarting forever. Started at boot by the "FamilyChat Bridge" task.
$app = Split-Path -Parent $MyInvocation.MyCommand.Path
$log = Join-Path $app 'logs\bridge.log'
Set-Location $app
while ($true) {
  if ((Test-Path $log) -and (Get-Item $log).Length -gt 5MB) { Move-Item -Force $log "$log.old" }
  Add-Content -Encoding ASCII $log "$(Get-Date -Format s)  starting"
  cmd /c "node bridge.js >> `"$log`" 2>&1"      # cmd keeps the log plain UTF-8 text
  $code = $LASTEXITCODE
  Add-Content -Encoding ASCII $log "$(Get-Date -Format s)  stopped (exit $code)"
  if ($code -eq 2 -or $code -eq 3) { break }
  Start-Sleep -Seconds 5
}
'@ | Set-Content -Encoding UTF8 (Join-Path $AppDir 'run-bridge.ps1')

Say '6/7  Start at boot, home network access, no sleep'
$taskName = 'FamilyChat Bridge'
if (-not $NoTask) {
  $act = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$AppDir\run-bridge.ps1`"" -WorkingDirectory $AppDir
  $trig = New-ScheduledTaskTrigger -AtStartup
  $set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) `
           -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
  $who = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
  Register-ScheduledTask -TaskName $taskName -Action $act -Trigger $trig -Settings $set -Principal $who -Force | Out-Null
  # HomeKit (thermostat) and Smart Life find devices with local broadcasts: allow Node on the home (Private) network only
  Get-NetFirewallRule -DisplayName 'FamilyChat Bridge (home network)' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  New-NetFirewallRule -DisplayName 'FamilyChat Bridge (home network)' -Direction Inbound -Program $node -Action Allow -Profile Private | Out-Null
  $prof = Get-NetConnectionProfile | Where-Object { $_.IPv4Connectivity -eq 'Internet' }
  foreach ($p in $prof) { if ($p.NetworkCategory -eq 'Public') { Write-Host "Your network '$($p.Name)' is set to Public. Set it to Private (Settings > Network > your connection) so the bridge can find devices." -ForegroundColor Yellow } }
  powercfg /change standby-timeout-ac 0
  powercfg /change hibernate-timeout-ac 0
}

Say '7/7  The familychat-bridge command'
@"
@echo off
rem familychat-bridge setup ^| check ^| pair-thermostat ^| smartlife-keys ^| start ^| stop ^| status ^| log   (run in an administrator window)
set APP=$AppDir
set CMD=%1
if "%CMD%"=="setup" ( node "%APP%\tools\setup.js" & goto :eof )
if "%CMD%"=="check" ( schtasks /End /TN "$taskName" >nul 2>&1 & powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { `$_.CommandLine -like '*bridge.js*' } | ForEach-Object { Stop-Process -Id `$_.ProcessId -Force }" & node "%APP%\tools\check.js" & echo. & echo (bridge stopped for the check: run  familychat-bridge start) & goto :eof )
if "%CMD%"=="pair-thermostat" ( call "%~f0" stop >nul & node "%APP%\tools\pair-homekit.js" %2 %3 %4 & goto :eof )
if "%CMD%"=="smartlife-keys" ( pushd "%APP%" & "%APP%\tinytuya-venv\Scripts\python.exe" -m tinytuya wizard && copy /Y devices.json tuya-devices.json >nul && (if exist snapshot.json copy /Y snapshot.json tuya-snapshot.json >nul) & echo Smart Life devices saved. & popd & goto :eof )
if "%CMD%"=="start" ( call "%~f0" stop >nul & schtasks /Run /TN "$taskName" >nul && echo started & goto :eof )
if "%CMD%"=="stop" ( schtasks /End /TN "$taskName" >nul 2>&1 & powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { `$_.CommandLine -like '*bridge.js*' } | ForEach-Object { Stop-Process -Id `$_.ProcessId -Force }" & echo stopped & goto :eof )
if "%CMD%"=="status" ( powershell -NoProfile -Command "`$r = Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { `$_.CommandLine -like '*bridge.js*' }; if (`$r) { 'running (process ' + `$r[0].ProcessId + ')' } else { 'not running' }; Get-Content '%APP%\logs\bridge.log' -Tail 5 -ErrorAction SilentlyContinue" & goto :eof )
if "%CMD%"=="log" ( powershell -NoProfile -Command "Get-Content '%APP%\logs\bridge.log' -Tail 100 -Wait" & goto :eof )
echo usage: familychat-bridge setup ^| check ^| pair-thermostat ^| smartlife-keys ^| start ^| stop ^| status ^| log
"@ | Set-Content -Encoding ASCII (Join-Path $AppDir 'familychat-bridge.cmd')
if (-not $NoTask) {
  $mp = [Environment]::GetEnvironmentVariable('Path', 'Machine')
  if (($mp -split ';') -notcontains $AppDir) { [Environment]::SetEnvironmentVariable('Path', "$mp;$AppDir", 'Machine') }
}

Say 'Installed.'
if (Select-String -Quiet -Path $envFile -Pattern '^FC_HUB_TOKEN=') {
  if (-not $NoTask) { Write-Host 'Settings found. Restarting the bridge...'; & (Join-Path $AppDir 'familychat-bridge.cmd') start }
} else {
  Write-Host 'Next: open a NEW administrator PowerShell and run   familychat-bridge setup   (then pair devices and run  familychat-bridge check)'
}
