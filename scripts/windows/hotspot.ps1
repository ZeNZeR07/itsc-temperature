# Turns on Windows Mobile Hotspot (the gateways connect to it; this PC is 192.168.137.1 on it).
# Usage: powershell -ExecutionPolicy Bypass -File hotspot.ps1 [-StatusOnly]
param([switch]$StatusOnly)

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]
function Await($op, [Type]$resultType) {
  $task = $asTaskGeneric.MakeGenericMethod($resultType).Invoke($null, @($op))
  $task.Wait(-1) | Out-Null
  $task.Result
}

$NetInfo = [Windows.Networking.Connectivity.NetworkInformation, Windows.Networking.Connectivity, ContentType = WindowsRuntime]
$Tethering = [Windows.Networking.NetworkOperators.NetworkOperatorTetheringManager, Windows.Networking.NetworkOperators, ContentType = WindowsRuntime]
$ResultType = [Windows.Networking.NetworkOperators.NetworkOperatorTetheringOperationResult, Windows.Networking.NetworkOperators, ContentType = WindowsRuntime]

# share the internet connection; with no internet, any connected profile still lets the hotspot start
# right after logon the network may not be up yet: wait up to 90 s for it
for ($i = 0; $i -lt 90; $i++) {
  $conn = $NetInfo::GetInternetConnectionProfile()
  if (-not $conn) { $conn = $NetInfo::GetConnectionProfiles() | Where-Object { $_.GetNetworkConnectivityLevel() -ne 0 } | Select-Object -First 1 }
  if ($conn -or $StatusOnly) { break }
  if ($i -eq 0) { Write-Host '[hotspot] Waiting for a network connection...' }
  Start-Sleep 1
}
if (-not $conn) { Write-Host '[hotspot] No network connection to share - connect Wi-Fi/LAN first.' -ForegroundColor Red; exit 1 }

$mgr = $Tethering::CreateFromConnectionProfile($conn)
$cfg = $mgr.GetCurrentAccessPointConfiguration()
$on = $mgr.TetheringOperationalState -eq 1
Write-Host ("[hotspot] SSID '{0}' - {1} - clients {2}/{3}" -f $cfg.Ssid, $(if ($on) { 'ON' } else { 'OFF' }), $mgr.ClientCount, $mgr.MaxClientCount)
if ($StatusOnly -or $on) { exit 0 }

# can fail while Wi-Fi is still settling after logon: try a few times
for ($try = 1; $try -le 3; $try++) {
  Write-Host "[hotspot] Turning on (try $try)..."
  $r = Await ($mgr.StartTetheringAsync()) $ResultType
  if ($r.Status -eq 0) { Write-Host '[hotspot] ON' -ForegroundColor Green; exit 0 }
  Start-Sleep 10
}
Write-Host ("[hotspot] Failed: {0} {1}" -f $r.Status, $r.AdditionalErrorMessage) -ForegroundColor Red
exit 1
