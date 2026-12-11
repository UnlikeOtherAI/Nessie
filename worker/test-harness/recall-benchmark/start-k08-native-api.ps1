$ErrorActionPreference = 'Stop'
. $env:G4_PROGRAMME_ENV
if ($env:G5_FIXTURE_DATABASE) { . (Join-Path $PSScriptRoot 'g5-fixture-environment.ps1') }
Set-Location -LiteralPath $env:K08_SOURCE
$guard = ([uri]$env:G4_EGRESS_GUARD).AbsoluteUri
$observerFile = if ($env:G4_NATIVE_STUDY -eq 'scale') { 'r23-native-observer.mjs' }
  elseif ($env:G5_STUDY_ROOT) { 'g5-native-observer.mjs' } else { 'k08-native-observer.mjs' }
$observer = ([uri](Join-Path $PSScriptRoot $observerFile)).AbsoluteUri
pnpm --filter @nessie/api exec tsx --import $guard --import $observer --import ./src/instrument.ts src/index.ts
exit $LASTEXITCODE
