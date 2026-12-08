$ErrorActionPreference = 'Stop'
$referenceRoot = 'C:/Program Files (x86)/Reference Assemblies/Microsoft/Framework/.NETFramework/v4.7.2'
$dotnet = 'C:/Program Files/dotnet/dotnet.exe'
$sdk = & $dotnet --list-sdks | ForEach-Object { ($_ -split ' ')[0] } | Select-Object -Last 1
$compiler = "C:/Program Files/dotnet/sdk/$sdk/Roslyn/bincore/csc.dll"
$binaryDir = Join-Path $PSScriptRoot 'bin'
New-Item -ItemType Directory -Path $binaryDir -Force | Out-Null
$compilerArguments = @('/nologo','/target:winexe','/langversion:7.3','/deterministic','/optimize+',"/out:$binaryDir/HandPrintFastLive.exe")
foreach ($name in @('mscorlib.dll','System.dll','System.Core.dll','System.Drawing.dll','System.Windows.Forms.dll','System.Web.Extensions.dll')) {
    $compilerArguments += '/reference:' + (Join-Path $referenceRoot $name)
}
foreach ($name in @('MercuryAPI.dll','LLRP.dll')) { $compilerArguments += '/reference:' + (Join-Path $PSScriptRoot "vendor/$name") }
$compilerArguments += Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'Source') -Filter '*.cs' | Select-Object -ExpandProperty FullName
& $dotnet $compiler @compilerArguments
if ($LASTEXITCODE -ne 0) { throw 'C# build failed.' }
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'vendor/MercuryAPI.dll'),(Join-Path $PSScriptRoot 'vendor/LLRP.dll'),(Join-Path $PSScriptRoot 'recorded-profile.json'),(Join-Path $PSScriptRoot 'held-out-replay.json') -Destination $binaryDir
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'App.config') -Destination (Join-Path $binaryDir 'HandPrintFastLive.exe.config')
if (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'samehand.json')) { Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'samehand.json') -Destination $binaryDir }
Write-Output 'Built HandPrintFastLive.exe'
