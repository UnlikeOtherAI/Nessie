[CmdletBinding()]
param([Parameter(Mandatory)][string]$SharedRuntime, [Parameter(Mandatory)][string]$AppCheckout)
$ErrorActionPreference = 'Stop'
. (Join-Path $SharedRuntime 'programme-env.ps1')
Set-Location -LiteralPath (Join-Path $AppCheckout 'api')
$observer = ([uri]$env:K16_OBSERVER).AbsoluteUri
node --import $observer --import ./dist/instrument.js ./dist/index.js
exit $LASTEXITCODE
