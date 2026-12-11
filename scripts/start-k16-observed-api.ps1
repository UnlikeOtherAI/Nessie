[CmdletBinding()]
param([Parameter(Mandatory)][string]$SharedRuntime, [Parameter(Mandatory)][string]$AppCheckout)
$ErrorActionPreference = 'Stop'
. (Join-Path $SharedRuntime 'programme-env.ps1')
if ($env:K16_SELECTED_FIXTURE) {
  $env:DATABASE_URL = $env:K16_FIXTURE_DATABASE_URL
  $env:NESSIE_DB_URL = $env:DATABASE_URL
}
Set-Location -LiteralPath (Join-Path $AppCheckout 'api')
$observer = ([uri]$env:K16_OBSERVER).AbsoluteUri
node --import $observer --import ./dist/instrument.js ./dist/index.js
exit $LASTEXITCODE
