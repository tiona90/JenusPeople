<#
.SYNOPSIS
  Builds the Teams app package (a zip of manifest.json and the two icons) to upload
  in the Teams admin center. See docs/teams/README.md.

.EXAMPLE
  ./teams-app/build-package.ps1 -BotAppId 00000000-0000-0000-0000-000000000000 -HostName people.example.com
#>
param(
    [Parameter(Mandatory = $true)][string]$BotAppId,
    [Parameter(Mandatory = $true)][string]$HostName,
    [string]$Version = "1.0.0"
)

$ErrorActionPreference = "Stop"
$here = $PSScriptRoot
$out = Join-Path $here "out"
$staging = Join-Path $out "package"

if (Test-Path $staging) { Remove-Item -Recurse -Force $staging }
New-Item -ItemType Directory -Force $staging | Out-Null

$manifest = Get-Content (Join-Path $here "manifest.template.json") -Raw
$manifest = $manifest.Replace("{{BOT_APP_ID}}", $BotAppId).Replace("{{HOST}}", $HostName)
$manifest = $manifest -replace '"version": "[^"]+"', ('"version": "' + $Version + '"')
# UTF-8 without a BOM: Teams rejects a manifest that starts with one.
[System.IO.File]::WriteAllText((Join-Path $staging "manifest.json"), $manifest, (New-Object System.Text.UTF8Encoding $false))

Copy-Item (Join-Path $here "color.png") $staging
Copy-Item (Join-Path $here "outline.png") $staging

$zip = Join-Path $out "jenus-people-teams-$Version.zip"
if (Test-Path $zip) { Remove-Item -Force $zip }
Compress-Archive -Path (Join-Path $staging "*") -DestinationPath $zip
Write-Output "Teams app package: $zip"
