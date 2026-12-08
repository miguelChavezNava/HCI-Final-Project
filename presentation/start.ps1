param([string]$ReaderServiceRoot = '', [int]$Port = 3004, [switch]$NoBrowser, [switch]$LocalOnly)
$ErrorActionPreference = 'Stop'
$appRoot = Split-Path $PSScriptRoot -Parent
if (-not $ReaderServiceRoot) { $ReaderServiceRoot = Join-Path (Split-Path $appRoot -Parent) 'ReaderService' }
$ReaderServiceRoot = (Resolve-Path -LiteralPath $ReaderServiceRoot).Path
$nodeExe = (Get-Command node -ErrorAction Stop).Source
$dataRoot = Join-Path $appRoot 'presentation-data'
New-Item -ItemType Directory -Path $dataRoot -Force | Out-Null
if (-not (Test-Path -LiteralPath (Join-Path $appRoot 'dist/index.html'))) { throw 'Build SameHand first with npm run build, or use the prepared presentation folder.' }
if (-not $LocalOnly -and (Test-Path -LiteralPath (Join-Path $dataRoot 'public.private.json'))) {
    & (Join-Path $PSScriptRoot 'start-public.ps1') -NoBrowser:$NoBrowser
    return
}
function Probe([string]$Url) { try { Invoke-RestMethod $Url -TimeoutSec 2 } catch { $null } }
function Start-Node([string]$Script, [string]$Directory, [string]$LogRoot, [string]$Name) {
    New-Item -ItemType Directory -Path $LogRoot -Force | Out-Null
    $process = Start-Process -FilePath $nodeExe -ArgumentList @(('"' + $Script + '"')) -WorkingDirectory $Directory -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $LogRoot ($Name + '.log')) -RedirectStandardError (Join-Path $LogRoot ($Name + '-error.log'))
    Set-Content -LiteralPath (Join-Path $LogRoot ($Name + '.pid')) -Value $process.Id
}
function Owned-Node([string]$PidFile, [string]$Script) {
    if (-not (Test-Path -LiteralPath $PidFile)) { return $null }
    $ownedId = [int](Get-Content -LiteralPath $PidFile)
    $owned = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $ownedId) -ErrorAction SilentlyContinue
    if ($owned -and $owned.Name -eq 'node.exe' -and $owned.CommandLine.IndexOf($Script, [StringComparison]::OrdinalIgnoreCase) -ge 0) { return $owned }
    return $null
}
$controllerUrl = 'http://127.0.0.1:8767'
$controller = Probe ($controllerUrl + '/api/frame')
if ($controller -and $controller.controllerVersion -ne 'handprint-controller-v3') {
    $pidFile = Join-Path $ReaderServiceRoot 'Data/server.pid'
    $script = Join-Path $ReaderServiceRoot 'Source/server.cjs'
    $ownedId = if (Test-Path -LiteralPath $pidFile) { [int](Get-Content -LiteralPath $pidFile) } else { 0 }
    $owned = if ($ownedId) { Get-CimInstance Win32_Process -Filter ('ProcessId=' + $ownedId) } else { $null }
    if (-not $owned -or $owned.Name -ne 'node.exe' -or $owned.CommandLine.IndexOf($script, [StringComparison]::OrdinalIgnoreCase) -lt 0) { throw 'A different service is using port 8767. Close the older reader-service window before starting this kit.' }
    if ($controller.thermal.rfActive) {
        Invoke-RestMethod ($controllerUrl + '/api/reader') -Method Post -ContentType 'application/json' -Body '{"command":"pause"}' | Out-Null
        Start-Sleep -Milliseconds 1000
        if ((Probe ($controllerUrl + '/api/frame')).thermal.rfActive) { throw 'RF is still active. Pause it before restarting the service.' }
    }
    Stop-Process -Id $ownedId
    $controller = $null
}
$readerExe = Join-Path $ReaderServiceRoot 'Reader/bin/HandPrintFastLive.exe'
$readers = @(Get-Process -Name HandPrintFastLive -ErrorAction SilentlyContinue)
if ($readers | Where-Object { $_.Path -ne $readerExe }) { throw 'Another HandPrint reader app is open. Close that app, then start this kit again; only one app can own the USB reader.' }
foreach ($reader in $readers) {
    $readerDetails=Get-CimInstance Win32_Process -Filter ('ProcessId='+$reader.Id)
    if ($readerDetails.CommandLine -notmatch '--setup-board') { throw 'HandPrint is open in a different mode. Close that reader window, then run this launcher again.' }
}
if (-not $readers) { Start-Process -FilePath $readerExe -ArgumentList '--setup-board' -WorkingDirectory (Split-Path $readerExe) -WindowStyle Hidden }
if (-not $controller) {
    Start-Node (Join-Path $ReaderServiceRoot 'Source/server.cjs') $ReaderServiceRoot (Join-Path $ReaderServiceRoot 'Data') 'server'
    for ($i = 0; $i -lt 30 -and -not $controller; $i++) { Start-Sleep -Milliseconds 200; $controller = Probe ($controllerUrl + '/api/frame') }
}
if ($controller.controllerVersion -ne 'handprint-controller-v3') { throw 'The reader service did not start. See ReaderService/Data/server-error.log.' }
$points = @($controller.estimateProfile.points | Sort-Object count)
if (-not $controller.estimateProfile.enabled -or $points.Count -ne 2 -or $points[0].count -ne 4 -or $points[0].lengthMm -ne 135 -or $points[1].count -ne 5 -or $points[1].lengthMm -ne 160) { throw 'The saved 135 mm / 160 mm prototype profile is not active. This launcher will not replace your calibration.' }
if ($controller.estimateProfile.scaleMode -ne 'linear_tag_bands' -or -not $controller.estimateScale.bands) { throw 'The calculated slider-scale mode is not active.' }
$cloudFile = Join-Path $dataRoot 'relay.private.json'
$agentScript = Join-Path $appRoot 'relay/agent.js'
$agent = Owned-Node (Join-Path $dataRoot 'relay.pid') $agentScript
if (-not $LocalOnly -and (Test-Path -LiteralPath $cloudFile)) {
    $cloud = Get-Content -LiteralPath $cloudFile -Raw | ConvertFrom-Json
    $target = [uri]$cloud.serverUrl
    if ($target.Scheme -ne 'https' -or $target.UserInfo -or $target.Query -or $target.Fragment -or $target.AbsolutePath -ne '/' -or $cloud.deviceToken.Length -lt 32) { throw 'The private cloud configuration is invalid. Run configure-cloud.ps1 again.' }
    $localWeb = Owned-Node (Join-Path $dataRoot 'samehand.pid') (Join-Path $appRoot 'server/index.js')
    if ($localWeb) { Stop-Process -Id $localWeb.ProcessId }
    if (-not $agent) {
        $env:HANDPRINT_RELAY_CONFIG = $cloudFile
        Start-Node $agentScript $appRoot $dataRoot 'relay'
    }
    $stationUrl = $target.GetLeftPart([UriPartial]::Authority) + '/#/station'
    Write-Output ('SameHand cloud station: ' + $stationUrl)
    Write-Output 'The USB reader connects in the background. Thermal and manual stops require facilitator attention.'
    if (-not $NoBrowser) { Start-Process $stationUrl }
    return
}
if ($agent) { Stop-Process -Id $agent.ProcessId }
$url = 'http://127.0.0.1:' + $Port
$site = Probe ($url + '/api/handprint/device')
if (-not $site) {
    $env:PORT = [string]$Port
    $env:DATA_FILE = Join-Path $dataRoot 'participants.json'
    $env:FACILITATOR_LOCAL_ACCESS = '1'
    $env:HANDPRINT_ALLOW_ESTIMATES = '1'
    $env:HANDPRINT_ALLOW_TEST = '0'
    $env:HANDPRINT_SAMPLE_WITHIN_BAND = '1'
    $env:HANDPRINT_DEVICE_URL = $controllerUrl
    $env:HANDPRINT_DEVICE_MODE = 'local'
    $env:HANDPRINT_AUTOMATIC_STATION = '1'
    $env:HANDPRINT_AUTO_CONNECT = '1'
    Start-Node (Join-Path $appRoot 'server/index.js') $appRoot $dataRoot 'samehand'
    for ($i = 0; $i -lt 30 -and -not $site; $i++) { Start-Sleep -Milliseconds 200; $site = Probe ($url + '/api/handprint/device') }
}
if ($site.integrationVersion -ne 'samehand-handprint-v5' -or -not $site.configured -or -not $site.withinBandSampling -or -not $site.autoConnectEnabled) { throw 'SameHand v5 did not start. See Web/presentation-data/samehand-error.log; port 3004 may already be in use.' }
Write-Output ('SameHand ready: ' + $url + '/#/station')
Write-Output 'The station prepares a fresh estimate and QR automatically. USB connects in the background; manual and thermal stops stay paused until a facilitator resumes.'
if (-not $NoBrowser) { Start-Process ($url + '/#/station') }
