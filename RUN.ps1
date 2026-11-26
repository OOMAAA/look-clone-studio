param([ValidateSet('Check','Install','Build','Start','Setup','Stop')][string]$Action='Start',[switch]$NoBrowser)
$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
$projectRoot=$PSScriptRoot
$logRoot=Join-Path $projectRoot 'logs'
New-Item -ItemType Directory -Path $logRoot -Force | Out-Null
Start-Transcript -Path (Join-Path $logRoot ($Action.ToLower()+'.log')) -Append | Out-Null
try {
 $localNode=Join-Path $projectRoot '.tools\node\node.exe'
 if (Test-Path -LiteralPath $localNode) { $nodeExe=$localNode } else { $nodeExe=(Get-Command node -ErrorAction Stop).Source }
 $env:PATH=(Split-Path -Parent $nodeExe)+';'+$env:PATH
 $ffmpeg=Get-ChildItem -LiteralPath (Join-Path $projectRoot '.tools\ffmpeg') -Recurse -Filter ffmpeg.exe -ErrorAction SilentlyContinue | Select-Object -First 1
 if ($ffmpeg) { $env:PATH=$ffmpeg.DirectoryName+';'+$env:PATH }
 $pythonExe=Join-Path $projectRoot '.venv\Scripts\python.exe'
 $npmCli=Join-Path $projectRoot '.tools\npm\package\bin\npm-cli.js'
 function Invoke-Npm([string[]]$NpmArgs) {
  if (Test-Path -LiteralPath $npmCli) { & $nodeExe $npmCli @NpmArgs } else { & npm.cmd @NpmArgs }
  if ($LASTEXITCODE -ne 0) { throw 'npm fallo. Revisa el log.' }
 }
 function Build-App {
  Push-Location -LiteralPath (Join-Path $projectRoot 'frontend')
  try { Invoke-Npm @('run','build') } finally { Pop-Location }
  if (!(Test-Path -LiteralPath (Join-Path $projectRoot 'frontend\dist\index.html'))) { throw 'No se genero frontend/dist/index.html' }
 }
 function Install-App {
  if (!(Test-Path -LiteralPath $pythonExe)) {
   $managedPython=Get-ChildItem -LiteralPath (Join-Path $projectRoot '.tools\python') -Filter python.exe -Recurse -ErrorAction SilentlyContinue | Where-Object { $_.FullName -notmatch '\\Lib\\' } | Select-Object -First 1
   if ($managedPython) { & $managedPython.FullName -m venv (Join-Path $projectRoot '.venv') }
   else { & py -3.11 -m venv (Join-Path $projectRoot '.venv') }
   if ($LASTEXITCODE -ne 0) { throw 'No se pudo crear Python 3.11. Instala Python 3.11 o restaura .tools/python.' }
  }
  & $pythonExe -m pip install --disable-pip-version-check -r (Join-Path $projectRoot 'backend\requirements.lock.txt')
  if ($LASTEXITCODE -ne 0) { throw 'Fallo instalando dependencias Python' }
  Push-Location -LiteralPath (Join-Path $projectRoot 'frontend')
  try { if (Test-Path -LiteralPath 'package-lock.json') { Invoke-Npm @('ci','--no-audit','--no-fund') } else { Invoke-Npm @('install','--no-audit','--no-fund') } } finally { Pop-Location }
  Build-App
 }
 function Read-Health {
  try { return Invoke-RestMethod -Uri 'http://127.0.0.1:8000/api/health' -TimeoutSec 2 } catch { return $null }
 }
 function Start-App {
  if (!(Test-Path -LiteralPath $pythonExe)) { throw 'Falta .venv. Ejecuta INSTALL.bat' }
  if (!(Test-Path -LiteralPath (Join-Path $projectRoot 'frontend\dist\index.html'))) { throw 'Falta frontend/dist. Ejecuta BUILD.bat' }
  foreach ($toolName in @('ffmpeg','ffprobe')) { if (!(Get-Command $toolName -ErrorAction SilentlyContinue)) { throw "Falta $toolName. Restaura .tools/ffmpeg o agregalo al PATH." } }
  $health=Read-Health
  if (!$health) {
   $portProbe=New-Object System.Net.Sockets.TcpClient; try { $portBusy=$portProbe.ConnectAsync('127.0.0.1',8000).Wait(500) } catch { $portBusy=$false } finally { $portProbe.Dispose() }
   if ($portBusy) { throw 'Puerto 8000 ocupado por otro programa. No se ha detenido ese programa.' }
   $server=Start-Process -FilePath $pythonExe -ArgumentList @('-m','uvicorn','backend.main:app','--host','127.0.0.1','--port','8000') -WorkingDirectory $projectRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logRoot 'server-out.log') -RedirectStandardError (Join-Path $logRoot 'server-error.log') -PassThru
   Set-Content -LiteralPath (Join-Path $logRoot 'server.pid') -Value $server.Id
   for ($attempt=0; $attempt -lt 30; $attempt++) {
    if ($server.HasExited) { throw 'El servidor termino. Revisa logs/server-error.log' }
    $health=Read-Health
    if ($health) { break }
    Start-Sleep -Milliseconds 500
   }
  }
  if (!$health -or $health.app -ne 'LOOK CLONE STUDIO' -or $health.project_root -ne $projectRoot) { throw 'No responde LOOK CLONE STUDIO en el puerto 8000' }
  if (!$health.ffmpeg -or !$health.ffprobe) { throw 'Servidor sin FFmpeg/ffprobe. Ejecuta STOP.bat y START.bat.' }
  Write-Host 'LOOK CLONE STUDIO listo: http://127.0.0.1:8000' -ForegroundColor Green
  if (!$NoBrowser) { try { Start-Process 'http://127.0.0.1:8000' } catch { Write-Host 'Abre http://127.0.0.1:8000 en tu navegador. El servidor esta listo.' -ForegroundColor Yellow } }
  if ($server) { Write-Host 'Servidor activo. Usa STOP.bat para detenerlo.'; $server.WaitForExit() }
 }
 switch ($Action) {
  'Check' {
   & $nodeExe --version
   if (Test-Path -LiteralPath $pythonExe) { & $pythonExe --version; & $pythonExe -m pip check } else { Write-Host 'Falta .venv: ejecutar INSTALL.bat' }
   foreach ($toolName in @('ffmpeg','ffprobe')) { $tool=(Get-Command $toolName -ErrorAction Stop).Source; Write-Host "$toolName = $tool"; & $tool -version | Select-Object -First 1 }
   & nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader
   Write-Host ('Frontend compilado: '+(Test-Path -LiteralPath (Join-Path $projectRoot 'frontend\dist\index.html')))
   Write-Host ('Espacio libre GB: '+([System.IO.DriveInfo]::new('C:\').AvailableFreeSpace/1GB).ToString('F1'))
  }
  'Install' { Install-App }
  'Build' { Build-App }
  'Start' { Start-App }
  'Setup' { Install-App; Start-App }
  'Stop' {
   $pidFile=Join-Path $logRoot 'server.pid'
   if (Test-Path -LiteralPath $pidFile) {
    $serverId=[int](Get-Content -LiteralPath $pidFile)
    $stopHealth=Read-Health
    if ($stopHealth -and $stopHealth.project_root -eq $projectRoot) { Set-Content -LiteralPath (Join-Path $logRoot 'stop.request') -Value $stopHealth.control_id -Encoding UTF8; for ($attempt=0; $attempt -lt 40; $attempt++) { Start-Sleep -Milliseconds 500; if (!(Read-Health)) { break } }; if (Read-Health) { throw 'El servidor sigue cerrando trabajos. Revisa logs.' }; Write-Host 'Servidor detenido' }
    else { Write-Host 'El servidor registrado ya no esta activo' }
   }
  }
 }
} catch { Write-Host ('ERROR: '+$_.Exception.Message) -ForegroundColor Red; Stop-Transcript | Out-Null; exit 1 }
Stop-Transcript | Out-Null



