$ErrorActionPreference = 'Stop'
. $env:G4_PROGRAMME_ENV
$guard = ([uri]$env:G4_EGRESS_GUARD).AbsoluteUri
$observer = ([uri](Join-Path $PSScriptRoot 'k08-native-observer.mjs')).AbsoluteUri
pnpm --filter @nessie/api exec tsx --import $guard --import $observer --import ./src/instrument.ts src/index.ts
exit $LASTEXITCODE
