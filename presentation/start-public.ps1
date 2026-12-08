param([string]$TunnelExe = '', [int]$Port = 3005, [switch]$NoBrowser, [switch]$Offline)
$ErrorActionPreference = 'Stop'
$appRoot = Split-Path $PSScriptRoot -Parent
$dataRoot = Join-Path $appRoot 'presentation-data'
New-Item -ItemType Directory -Path $dataRoot -Force | Out-Null
# A public presentation has its own store. Never import local participant records.
$publicDataRoot = Join-Path $dataRoot 'public-demo'
New-Item -ItemType Directory -Path $publicDataRoot -Force | Out-Null
if (-not $TunnelExe) { $TunnelExe = Join-Path (Split-Path $appRoot -Parent) 'Tools\cloudflared.exe' }
if (-not $Offline) { $TunnelExe = (Resolve-Path -LiteralPath $TunnelExe).Path }
$nodeExe = (Get-Command node -ErrorAction Stop).Source
$webScript = Join-Path $appRoot 'server\index.js'
function Probe([string]$Url) { try { Invoke-RestMethod $Url -TimeoutSec 3 } catch { $null } }
function Owned([string]$Name, [string]$Script) {
    $file=Join-Path $dataRoot ($Name+'.pid')
    if (-not (Test-Path -LiteralPath $file)) { return $null }
    $processId=[int](Get-Content -LiteralPath $file)
    $process=Get-CimInstance Win32_Process -Filter ('ProcessId='+$processId) -ErrorAction SilentlyContinue
    if ($process -and $process.CommandLine.IndexOf($Script,[StringComparison]::OrdinalIgnoreCase) -ge 0) { return $process }
    return $null
}
function Secret {
    $bytes=New-Object byte[] 24
    $rng=[Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return [BitConverter]::ToString($bytes).Replace('-','').ToLowerInvariant()
}
function Start-PublicWeb([string]$BaseUrl) {
    $env:PORT=[string]$Port
    $env:DATA_FILE=Join-Path $publicDataRoot 'participants.json'
    $env:HANDPRINT_AUTO_STATE_FILE=Join-Path $dataRoot 'reader-auto-state.json'
    $env:FACILITATOR_LOCAL_ACCESS='0'
    $env:FACILITATOR_PASSCODE=$config.facilitatorPasscode
    $env:PUBLIC_BASE_URL=$BaseUrl
    $env:HANDPRINT_DEVICE_MODE='local'
    $env:HANDPRINT_DEVICE_URL='http://127.0.0.1:8767'
    $env:HANDPRINT_AUTO_CONNECT='1'
    $env:HANDPRINT_AUTOMATIC_STATION='1'
    $env:HANDPRINT_ALLOW_ESTIMATES='1'
    $env:HANDPRINT_SAMPLE_WITHIN_BAND='1'
    $env:HANDPRINT_ALLOW_TEST='0'
    $process=Start-Process -FilePath $nodeExe -ArgumentList @(('"'+$webScript+'"')) -WorkingDirectory $appRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $dataRoot 'public-samehand.log') -RedirectStandardError (Join-Path $dataRoot 'public-samehand-error.log')
    Set-Content -LiteralPath (Join-Path $dataRoot 'public-samehand.pid') -Value $process.Id
    $env:FACILITATOR_PASSCODE=$null
    $health=$null
    for ($i=0;$i -lt 20 -and -not $health;$i++) { Start-Sleep -Milliseconds 250;$health=Probe ('http://127.0.0.1:'+$Port+'/api/health') }
    if ($health.version -ne 5) { throw 'The protected public app did not start. See presentation-data/public-samehand-error.log.' }
    $access=Probe ('http://127.0.0.1:'+$Port+'/api/admin/status')
    if ($access.admin -ne $false -or -not $access.passcodeSet) { Stop-Process -Id $process.Id;throw 'Public facilitator access was not protected; publication stopped.' }
}
$readerExe=Join-Path (Split-Path $appRoot -Parent) 'ReaderService\Reader\bin\HandPrintFastLive.exe'
$readers=@(Get-Process -Name HandPrintFastLive -ErrorAction SilentlyContinue)
if ($readers | Where-Object {$_.Path -ne $readerExe}) { throw 'An older HandPrint reader app is open. Close it, then run this launcher again.' }
foreach ($reader in $readers) {
    $readerDetails=Get-CimInstance Win32_Process -Filter ('ProcessId='+$reader.Id)
    if ($readerDetails.CommandLine -notmatch '--setup-board') { throw 'HandPrint is open in a different mode. Close that reader window, then run Start Public SameHand.cmd again.' }
}
if (-not $readers) { Start-Process -FilePath $readerExe -ArgumentList '--setup-board' -WorkingDirectory (Split-Path $readerExe) -WindowStyle Hidden }
$controller=Probe 'http://127.0.0.1:8767/api/frame'
if (-not $controller) { & (Join-Path $PSScriptRoot 'start.ps1') -LocalOnly -NoBrowser }
$controller=Probe 'http://127.0.0.1:8767/api/frame'
if ($controller.controllerVersion -ne 'handprint-controller-v3') { throw 'Start the matching reader service before opening the public station.' }
$local=Owned 'samehand' $webScript
if ($local) {
    $listener=Get-NetTCPConnection -State Listen -LocalPort 3004 -ErrorAction SilentlyContinue
    if ($listener.OwningProcess -contains $local.ProcessId) { Stop-Process -Id $local.ProcessId }
}
$configFile=Join-Path $dataRoot 'public.private.json'
$config=if(Test-Path -LiteralPath $configFile){Get-Content -LiteralPath $configFile -Raw | ConvertFrom-Json}else{$null}
if (-not $config) { $config=[pscustomobject]@{facilitatorPasscode=(Secret);url='';port=$Port} }
if ($config.facilitatorPasscode.Length -lt 32) { throw 'The private public-station configuration is invalid.' }
$localModeFile=Join-Path $dataRoot 'local-only.mode'
if ($Offline) {
    $localUrl='http://127.0.0.1:'+$Port
    $public=Owned 'public-samehand' $webScript
    $health=Probe ($localUrl+'/api/health')
    if (-not ($public -and $health.version -eq 5 -and (Test-Path -LiteralPath $localModeFile))) {
        # Keep the same on-disk guest store and passcode when changing transport.
        if ($public) { Stop-Process -Id $public.ProcessId }
        if (Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue) { throw 'The local station port is occupied by another process.' }
        $config | ConvertTo-Json | Set-Content -LiteralPath $configFile -Encoding ASCII
        Set-Content -LiteralPath $localModeFile -Value 'Local display only. Run Start Public SameHand.cmd to restore public QR links.'
        Start-PublicWeb $localUrl
    }
    Write-Output ('LOCAL-ONLY SameHand: '+$localUrl+'/#/station')
    Write-Output 'No internet or tunnel check was required. This uses the same saved guests and calibration.'
    Write-Output 'Phone QR access is unavailable in this mode. QR links can be opened on this laptop.'
    Write-Output 'Reader controls: http://127.0.0.1:8767/ . Existing manual and thermal stops remain in force.'
    if (-not $NoBrowser) { Start-Process ($localUrl+'/#/station') }
    return
}
$tunnel=Owned 'public-tunnel' $TunnelExe
$public=Owned 'public-samehand' $webScript
if ($tunnel -and $public -and $config.url -and -not (Test-Path -LiteralPath $localModeFile) -and (Probe ('http://127.0.0.1:'+$Port+'/api/health'))) {
    $remoteHealth=Probe ($config.url.TrimEnd('/')+'/api/health')
    if ($remoteHealth.version -eq 5) {
        Write-Output ('Public SameHand station: '+$config.url+'/#/station')
        if (-not $NoBrowser) { Start-Process ($config.url+'/#/station') }
        return
    }
    Write-Output 'The previous public link is unavailable. Replacing the expired tunnel.'
    Stop-Process -Id $tunnel.ProcessId
    $tunnel=$null
}
if ($public) { Stop-Process -Id $public.ProcessId }
if (Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue) { throw 'The public station port is already in use by another process.' }
# Verify the isolated, authenticated app before starting any public tunnel.
Start-PublicWeb $config.url
if (Test-Path -LiteralPath $localModeFile) { Remove-Item -LiteralPath $localModeFile -Force }
if ($tunnel) {
    $remoteHealth=if($config.url){Probe ($config.url.TrimEnd('/')+'/api/health')}else{$null}
    if ($remoteHealth.version -ne 5) {
        Stop-Process -Id $tunnel.ProcessId
        $tunnel=$null
    }
}
if (-not $tunnel) {
    $tunnel=Start-Process -FilePath $TunnelExe -ArgumentList @('tunnel','--no-autoupdate','--protocol','http2','--edge-ip-version','4','--url',('http://127.0.0.1:'+$Port)) -WorkingDirectory $appRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $dataRoot 'public-tunnel.log') -RedirectStandardError (Join-Path $dataRoot 'public-tunnel-error.log')
    Set-Content -LiteralPath (Join-Path $dataRoot 'public-tunnel.pid') -Value $tunnel.Id
}
$url=''
for ($i=0;$i -lt 80 -and -not $url;$i++) {
    $log=Get-Content -LiteralPath (Join-Path $dataRoot 'public-tunnel-error.log') -Raw -ErrorAction SilentlyContinue
    if ($log) { $match=[regex]::Match($log,'https://[a-z0-9-]+\.trycloudflare\.com');if ($match.Success) { $url=$match.Value } }
    if (-not $url) { Start-Sleep -Milliseconds 500 }
}
if (-not $url) { throw 'The public tunnel did not return a URL. See presentation-data/public-tunnel-error.log.' }
$initialUrl=$config.url
$config.url=$url;$config.port=$Port
$config | ConvertTo-Json | Set-Content -LiteralPath $configFile -Encoding ASCII
if ($initialUrl -ne $url) { $public=Owned 'public-samehand' $webScript;Stop-Process -Id $public.ProcessId;Start-PublicWeb $url }
$remoteHealth=$null
$publicReadyDeadline=[DateTime]::UtcNow.AddSeconds(45)
do {
    $remoteHealth=Probe ($url+'/api/health')
    if ($remoteHealth.version -ne 5 -and [DateTime]::UtcNow -lt $publicReadyDeadline) { Start-Sleep -Seconds 1 }
} while ($remoteHealth.version -ne 5 -and [DateTime]::UtcNow -lt $publicReadyDeadline)
if ($remoteHealth.version -ne 5) {
    throw 'The local app is running, but its public link is not reachable yet. Wait 30 seconds and run Start Public SameHand.cmd again. If it still fails, check this laptop internet connection. Local reader recovery: http://127.0.0.1:8767/'
}
Set-Content -LiteralPath (Join-Path $dataRoot 'public-url.txt') -Value $url
Write-Output ('Public SameHand station: '+$url+'/#/station')
Write-Output 'Guests can use cellular data or any Wi-Fi. Keep this laptop awake and connected; this presentation URL lasts while the tunnel runs.'
Write-Output 'Facilitator access requires the private passcode in Web/presentation-data/public.private.json.'
if (-not $NoBrowser) { Start-Process ($url+'/#/station') }
