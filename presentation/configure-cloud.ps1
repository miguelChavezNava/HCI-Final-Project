param([string]$ServerUrl = '')
$ErrorActionPreference = 'Stop'
$appRoot = Split-Path $PSScriptRoot -Parent
$dataRoot = Join-Path $appRoot 'presentation-data'
if (-not $ServerUrl) { $ServerUrl = Read-Host 'Public SameHand HTTPS address (for example https://samehand.example)' }
$target = [uri]$ServerUrl.Trim()
if (-not $target.IsAbsoluteUri -or $target.Scheme -ne 'https' -or $target.UserInfo -or $target.Query -or $target.Fragment -or $target.AbsolutePath -ne '/') { throw 'Enter the HTTPS origin only, without a page path, password or query.' }
$secret = Read-Host 'Private device token from the hosted server settings' -AsSecureString
$secretPtr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
try { $deviceToken = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($secretPtr) }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($secretPtr) }
if ($deviceToken.Length -lt 32 -or $deviceToken -match '\s') { throw 'The device token must contain at least 32 characters without whitespace.' }
New-Item -ItemType Directory -Path $dataRoot -Force | Out-Null
$config = [ordered]@{serverUrl=$target.GetLeftPart([UriPartial]::Authority);deviceToken=$deviceToken;deviceId='handprint-main';readerServiceUrl='http://127.0.0.1:8767';dataDirectory=$dataRoot}
$file = Join-Path $dataRoot 'relay.private.json'
$config | ConvertTo-Json | Set-Content -LiteralPath $file -Encoding ASCII
$deviceToken = $null
Write-Output 'Cloud connection saved privately on this laptop. Start SameHand.cmd opens the automatic station.'
