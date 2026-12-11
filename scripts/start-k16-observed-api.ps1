[CmdletBinding()]
param([Parameter(Mandatory)][string]$SharedRuntime)
$ErrorActionPreference = 'Stop'
. (Join-Path $SharedRuntime 'programme-env.ps1')
$observer = ([uri]$env:K16_OBSERVER).AbsoluteUri
pnpm --filter @nessie/api exec tsx --import $observer --import ./src/instrument.ts src/index.ts
exit $LASTEXITCODE
