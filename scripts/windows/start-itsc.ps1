# Desktop launcher: hotspot on -> broker + API + web (no simulator) in their own window -> open the site.
$root = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$host.UI.RawUI.WindowTitle = 'ITSC launcher'

& (Join-Path $PSScriptRoot 'hotspot.ps1')
if ($LASTEXITCODE -ne 0) { Write-Host 'Hotspot did not start - the gateways cannot connect. Continuing with the web anyway.' -ForegroundColor Yellow }

function Listening($port) { [bool](Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue) }

if ((Listening 3001) -or (Listening 5173) -or (Listening 1883)) {
  Write-Host 'Server is already running (port 1883/3001/5173 in use) - not starting it again.' -ForegroundColor Yellow
} else {
  # its own window, so closing it stops the server
  $cmd = 'title ITSC server (close this window to stop) && npx concurrently -n mqtt,api,web "npm run dev:broker" "npm run dev -w backend" "npm run dev -w frontend"'
  Start-Process cmd.exe -ArgumentList '/k', $cmd -WorkingDirectory $root
  Write-Host 'Starting server...'
  for ($i = 0; $i -lt 120 -and -not ((Listening 3001) -and (Listening 5173)); $i++) { Start-Sleep 1 }
  if (-not ((Listening 3001) -and (Listening 5173))) { Write-Host 'Server not up after 120 s - check the "ITSC server" window.' -ForegroundColor Red; Read-Host 'Press Enter to close'; exit 1 }
}

Start-Process 'http://localhost:5173'
Write-Host 'Done. Web: http://localhost:5173 (gateways use MQTT 192.168.137.1:1883)' -ForegroundColor Green
Start-Sleep 4
