[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$AppCheckout,
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')][string]$AppRevision,
  [Parameter(Mandatory)][string]$OperatorLauncher,
  [Parameter(Mandatory)][string]$EgressGuard,
  [Parameter(Mandatory)][string]$ReceiptRoot,
  [string]$SharedRuntime,
  [ValidatePattern('^weekly_projection_test_(g5|r23)_[a-z0-9_]+$')][string]$FixtureDatabase,
  [string]$PreviousActiveReceipt,
  [ValidateSet('scheduled','scoped-reader','scale')][string]$Study = 'scheduled',
  [string]$G5StudyRoot,
  [ValidateSet('standard','agent_managed')][string]$G5ContextStrategy = 'standard',
  [ValidateRange(1, 60)][int]$G5MaxPairs = 60
)
$ErrorActionPreference = 'Stop'
$AppCheckout = (Resolve-Path -LiteralPath $AppCheckout).Path
$OperatorLauncher = (Resolve-Path -LiteralPath $OperatorLauncher).Path
$env:G4_EGRESS_GUARD = (Resolve-Path -LiteralPath $EgressGuard).Path
$runtime = if ($SharedRuntime) { (Resolve-Path -LiteralPath $SharedRuntime).Path } else { Join-Path $AppCheckout '.artifacts/shared-runtime' }
$baseline = (Resolve-Path -LiteralPath (Join-Path $runtime '../..')).Path
$baselineRevision = (git -C $baseline rev-parse HEAD).Trim()
$env:G5_FIXTURE_DATABASE = $FixtureDatabase
if ($Study -eq 'scale') {
  if ($FixtureDatabase -cnotmatch '^weekly_projection_test_r23_(300|1000|3000|10000|20000)_(raw|resolved)_[a-z0-9]+$' -or
    $G5StudyRoot -or $PreviousActiveReceipt -or !$env:R23_PREFIX_ROOT) { throw 'Scale requires a fresh isolated R23 database and its frozen corpus.' }
  $env:R23_SIZE = $Matches[1]
  $env:R23_STORE = $Matches[2]
} elseif ($FixtureDatabase -and (!$G5StudyRoot -or $FixtureDatabase -cnotmatch '^weekly_projection_test_g5_')) {
  throw 'The disposable G5 database requires a G5 study.'
}
$env:G4_PROGRAMME_ENV = Join-Path $runtime 'programme-env.ps1'
$launcher = Join-Path $runtime 'start-api.ps1'
if ((git -C $AppCheckout rev-parse HEAD) -ne $AppRevision) { throw 'App revision mismatch' }
if (!(Test-Path -LiteralPath $launcher -PathType Leaf) -or !(Test-Path -LiteralPath $env:G4_PROGRAMME_ENV -PathType Leaf)) {
  throw 'Existing app launcher or programme environment missing'
}
if (Test-Path -LiteralPath $ReceiptRoot) { throw 'Use a fresh receipt directory' }
$env:K08_RECEIPT_ROOT = (New-Item -ItemType Directory -Path $ReceiptRoot).FullName
$env:K08_SOURCE = $AppCheckout
$env:G4_APP_REVISION = $AppRevision
$env:G4_NATIVE_STUDY = $Study
  if ($G5StudyRoot -and ($PreviousActiveReceipt -or $Study -ne 'scheduled')) { throw 'Choose one journey type' }
$env:G5_STUDY_ROOT = if ($G5StudyRoot) { (Resolve-Path -LiteralPath $G5StudyRoot).Path } else { $null }
$env:G5_MAX_PAIRS = if ($G5StudyRoot) { [string]$G5MaxPairs } else { $null }
$env:G5_CONTEXT_STRATEGY = if ($G5StudyRoot) { $G5ContextStrategy } else { $null }
$env:G5_APP_REVISION = if ($G5StudyRoot) { $AppRevision } else { $null }
$compiledWorker = Join-Path $AppCheckout 'worker/dist/run/execute/run-inference.js'
$env:G4_WORKER_INFERENCE_SHA256 = (Get-FileHash -LiteralPath $compiledWorker).Hash.ToLowerInvariant()
if ($Study -eq 'scoped-reader' -and $PreviousActiveReceipt) { throw 'Run the preregistered scoped-reader plan from a fresh receipt directory' }
$env:G4_PREVIOUS_ACTIVE = if ($PreviousActiveReceipt) { (Resolve-Path -LiteralPath $PreviousActiveReceipt).Path } else { $null }
$pwsh = (Get-Process -Id $PID).Path
$harness = $PSScriptRoot

function Start-App ([string]$entry, [string]$name) {
  $working = if ($name -eq 'restored') { $baseline } else { $AppCheckout }
  $launch = @{
    ArgumentList = @('-NoProfile', '-File', ('"' + $entry + '"')); WorkingDirectory = $working
    Environment = @{ TSX_TSCONFIG_PATH = $null }
    WindowStyle = 'Hidden'; RedirectStandardOutput = (Join-Path $env:K08_RECEIPT_ROOT "$name.log")
    RedirectStandardError = (Join-Path $env:K08_RECEIPT_ROOT "$name.err.log"); PassThru = $true
  }
  Start-Process $pwsh @launch
}

function Write-Receipt ([string]$name, $receipt) {
  $receipt | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $env:K08_RECEIPT_ROOT "$name.json")
}

function Wait-Ready ([string]$name, $handle) {
  for ($i = 0; $i -lt 85; $i++) {
    if ($handle.HasExited) { throw "$name process exited" }
    try {
      $direct = (Invoke-RestMethod 'http://127.0.0.1:15454/api/health/ready' -TimeoutSec 2).data
      $proxy = (Invoke-RestMethod 'http://127.0.0.1:15455/api/health/ready' -TimeoutSec 2).data
      if ($direct.ready -and $direct.checks.worker -eq 'up' -and $proxy.ready) {
        Write-Receipt "$name-readiness" @{ ready = $true; proxy = $true; worker = $direct.checks.worker;
          revision = if ($name -eq 'restored') { $baselineRevision } else { $AppRevision }; handle = $handle.Id; at = [DateTimeOffset]::UtcNow }
        return
      }
    } catch {}
    Start-Sleep -Seconds 1
  }
  throw "$name readiness timed out"
}

function Find-AppLauncher {
  $walk = (Get-NetTCPConnection -LocalPort 15454 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1).OwningProcess
  for ($i = 0; $i -lt 15 -and $walk -gt 1; $i++) {
    $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$walk"
    if (!$proc) { break }
    if ($proc.CommandLine.Replace('\', '/') -like ('*' + $launcher.Replace('\', '/') + '*')) { return $walk }
    $walk = $proc.ParentProcessId
  }
  throw 'Existing app listener does not belong to the known baseline process tree'
}

function Get-ModelBinding {
  $models = Join-Path $env:LOCALAPPDATA 'LocalModels'
  $state = Get-Content -Raw -LiteralPath (Join-Path $models 'state/server-state.json') | ConvertFrom-Json
  $backend = Get-CimInstance Win32_Process -Filter "ProcessId=$($state.pid)"
  $profile = Get-Content -Raw -LiteralPath $state.config | ConvertFrom-Json
  $inventory = Get-Content -Raw -LiteralPath (Join-Path $models 'launcher/local-models.json') | ConvertFrom-Json
  $entry = $inventory.models | Where-Object key -eq $state.key
  $health = Invoke-RestMethod 'http://127.0.0.1:18080/health' -TimeoutSec 3
  if (!$backend -or $backend.CommandLine -notlike "*$($state.config)*" -or $backend.CommandLine -notmatch 'serve\.server' -or
    !$entry -or $entry.python -ne $backend.ExecutablePath -or $entry.model_id -ne $profile.model_name -or
    $profile.port -ne 18080 -or !$health.loaded -or $health.model -ne $profile.model_name) {
    throw 'Active tokenizer could not be bound to the loaded Strata profile'
  }
  $env:G4_MODEL = $health.model
  $env:G4_PYTHON = $entry.python
  $env:G4_STRATA_TOKENIZER = Join-Path $entry.source_root 'tools/strata_tokenizer.py'
  $env:G4_TOKENIZER_PACK = $profile.tokenizer
  $fingerprint = & $env:G4_PYTHON -B (Join-Path $harness 'strata-token-offsets.py') fingerprint $env:G4_STRATA_TOKENIZER $env:G4_TOKENIZER_PACK
  if ($LASTEXITCODE -ne 0) { throw 'Tokenizer fingerprint failed' }
  $receipt = $fingerprint | ConvertFrom-Json
  return @{ model = $health.model; loaded = $health.loaded; profile = $state.key; backendPid = $state.pid;
    configSha256 = (Get-FileHash -LiteralPath $state.config).Hash; fingerprint = $receipt }
}

& $OperatorLauncher -Coordinator Maxis -Action {
  . $env:G4_PROGRAMME_ENV
  if ($FixtureDatabase) { . (Join-Path $harness 'g5-fixture-environment.ps1') }
  $binding = Get-ModelBinding
  $env:G4_TOKENIZER_PIN = $binding.fingerprint.tokenizer
  Write-Receipt 'strata-before' $binding
  if ($Study -eq 'scale') {
    Push-Location (Join-Path $AppCheckout 'worker')
    try {
      node --import tsx (Join-Path $harness 'r23-native-fixture.mjs') --bootstrap
      if ($LASTEXITCODE -ne 0) { throw 'R23 fixture initialization failed' }
    } finally { Pop-Location }
  }
  $old = Find-AppLauncher
  taskkill.exe /PID $old /T /F | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Known app process tree could not be stopped' }
  $replacement = $null
  try {
    $replacement = Start-App (Join-Path $harness 'start-k08-native-api.ps1') 'instrumented'
    Wait-Ready 'instrumented' $replacement
    if (!(Test-Path -LiteralPath (Join-Path $env:K08_RECEIPT_ROOT 'transport-hook.json') -PathType Leaf)) {
      throw 'The loaded worker did not attach the structural transport hook'
    }
    $journey = if ($G5StudyRoot) { 'run-g5-native-journeys.mjs' }
      elseif ($Study -eq 'scoped-reader') { 'run-scoped-reader-native.mjs' }
      else { 'run-k08-native-journeys.mjs' }
    if ($Study -eq 'scale') {
      Push-Location (Join-Path $AppCheckout 'worker')
      try { node --import tsx (Join-Path $harness 'run-r23-native.mjs') } finally { Pop-Location }
    } else { node (Join-Path $harness $journey) }
    if ($LASTEXITCODE -ne 0) { throw 'The scheduled memory evaluation needs receipt reconciliation' }
  } finally {
    if ($replacement -and !$replacement.HasExited) {
      taskkill.exe /PID $replacement.Id /T /F | Out-Null
      if ($LASTEXITCODE -ne 0) { throw 'Instrumented app process tree could not be stopped' }
    }
    $restored = Start-App $launcher 'restored'
    Wait-Ready 'restored' $restored
    $after = Get-ModelBinding
    Write-Receipt 'strata-after' $after
    if ($after.fingerprint.tokenizer -ne $binding.fingerprint.tokenizer -or $after.backendPid -ne $binding.backendPid -or
      $after.configSha256 -ne $binding.configSha256) { throw 'Strata runtime changed during the journey' }
  }
}
