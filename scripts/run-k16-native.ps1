[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$CoordinatorRoot,
  [Parameter(Mandatory)][string]$SharedRuntime,
  [Parameter(Mandatory)][string]$ExpectedModel,
  [Parameter(Mandatory)][string]$Output,
  [Parameter(Mandatory)][string]$ExpectedRevision,
  [string]$AppCheckout,
  [ValidatePattern('^[0-9a-f]{40}$')][string]$AppRevision,
  [ValidatePattern('^memory_baseline_k16_[a-z0-9_]+$')][string]$FixtureDatabase,
  [switch]$Transfer,
  [switch]$MemoryOnly
)
$ErrorActionPreference = 'Stop'
if ($Transfer -and $MemoryOnly) { throw 'Choose a single K16 bank.' }
$repo = Split-Path $PSScriptRoot -Parent
$revision = (git -C $repo rev-parse HEAD).Trim()
if ($revision -ne $ExpectedRevision -or (git -C $repo status --porcelain)) {
  throw 'The checkout must match the pinned, clean evaluation revision.'
}
$runtime = (Resolve-Path -LiteralPath $SharedRuntime).Path
$baseline = (Resolve-Path -LiteralPath (Join-Path $runtime '../..')).Path
if ([bool]$AppCheckout -ne [bool]$AppRevision) { throw 'Supply the application checkout and its revision together.' }
$appRoot = if ($AppCheckout) { (Resolve-Path -LiteralPath $AppCheckout).Path } else { $baseline }
$appHead = (git -C $appRoot rev-parse HEAD).Trim()
if ($AppRevision -and ($appHead -ne $AppRevision -or (git -C $appRoot status --porcelain))) {
  throw 'The application checkout must be clean at the requested revision.'
}
$appApi = Join-Path $appRoot 'api'
Push-Location $appApi
try {
  $workerEntry = & node --input-type=module -e "import {realpathSync} from 'node:fs'; import {fileURLToPath} from 'node:url'; console.log(realpathSync(fileURLToPath(import.meta.resolve('@nessie/worker'))))"
  if ($LASTEXITCODE -ne 0) { throw 'The API cannot resolve its embedded worker.' }
} finally { Pop-Location }
$expectedWorker = (Resolve-Path -LiteralPath (Join-Path $appRoot 'worker/dist/index.js')).Path
if ($workerEntry -ne $expectedWorker) { throw 'The API resolves its worker outside the selected build.' }
$recallModules = [ordered]@{}
foreach ($name in 'memory', 'memory-lineage', 'run-setup') {
  $recallModules[$name] = (Get-FileHash -LiteralPath (Join-Path $appRoot "worker/dist/run/execute/$name.js")).Hash
}
$originalEntry = Join-Path $runtime 'start-api.ps1'
$pidFile = Join-Path $runtime 'api.pid'
$env:K16_TRANSFER_BANK = if ($Transfer) { '1' } else { $null }
$env:K16_SELECTED_FIXTURE = $null
if ($FixtureDatabase) {
  $fixtureUri = $null
  if (![uri]::TryCreate($env:K16_FIXTURE_DATABASE_URL, [UriKind]::Absolute, [ref]$fixtureUri) -or
    $fixtureUri.Scheme -ne 'postgresql' -or $fixtureUri.Host -ne '127.0.0.1' -or $fixtureUri.Port -ne 15462 -or
    $fixtureUri.AbsolutePath -cne ('/' + $FixtureDatabase) -or $fixtureUri.Query -or $fixtureUri.Fragment) {
    throw 'The fixture profile must identify the named K16 database on the shared loopback PostgreSQL instance.'
  }
}
$env:K16_MEMORY_ONLY_BANK = if ($MemoryOnly) { '1' } else { $null }
$env:K16_LIVE_RECEIPTS = [IO.Path]::GetFullPath($Output)
$env:K16_WIRE_PATH = Join-Path $env:K16_LIVE_RECEIPTS 'provider.jsonl'
$env:K16_OBSERVER = Join-Path $repo 'worker/test-harness/memory-catalogue/k16-observe-provider.mjs'
$env:K16_TRANSPORT_MODULE = Join-Path $appRoot 'packages/runtime/dist/inference/inference-transport.js'
if (!(Test-Path -LiteralPath $env:K16_TRANSPORT_MODULE)) { throw 'The shared runtime is missing its inference transport.' }
$pwsh = (Get-Process -Id $PID).Path

function Start-Api ($Entry, $Label, $Extra) {
  $options = @{
    ArgumentList = @('-NoProfile','-File',$Entry) + $Extra
    WorkingDirectory = $baseline
    # Each API resolves its own packages. Only the fixture runner needs its source-path overrides.
    Environment = @{ TSX_TSCONFIG_PATH = $null }
    WindowStyle = 'Hidden'
    RedirectStandardOutput = Join-Path $env:K16_LIVE_RECEIPTS "$Label.log"
    RedirectStandardError = Join-Path $env:K16_LIVE_RECEIPTS "$Label.err.log"
    PassThru = $true
  }
  Start-Process $pwsh @options
}

function Wait-Ready ($Process, $Label) {
  for ($attempt = 0; $attempt -lt 65; $attempt++) {
    if ($Process.HasExited) { throw "$Label API exited" }
    try {
      $direct = Invoke-RestMethod 'http://127.0.0.1:15454/api/health/ready' -TimeoutSec 2
      $proxy = Invoke-RestMethod 'http://127.0.0.1:15455/api/health/ready' -TimeoutSec 2
      if ($direct.data.ready -and $direct.data.checks.worker -eq 'up' -and $proxy.data.ready) {
        @{ worker = $direct.data.checks.worker; direct = $direct.data.ready; proxy = $proxy.data.ready } |
          ConvertTo-Json | Set-Content (Join-Path $env:K16_LIVE_RECEIPTS "$Label-readiness.json")
        return
      }
    } catch {}
    Start-Sleep -Seconds 1
  }
  throw "$Label API readiness timed out"
}

& (Join-Path $CoordinatorRoot 'run-local-eval.ps1') -Coordinator Maxis -Action {
  $health = Invoke-RestMethod -Uri 'http://127.0.0.1:18080/health' -TimeoutSec 5
  if ($health.model -ne $ExpectedModel) { throw 'The loaded Maxis Strata model changed.' }
  $receipt = Join-Path $env:K16_LIVE_RECEIPTS 'execution.json'
  if (Test-Path -LiteralPath $receipt) { throw 'Use a new receipt directory.' }
  New-Item -ItemType Directory -Force $env:K16_LIVE_RECEIPTS | Out-Null
  . (Join-Path $runtime 'programme-env.ps1')
  $env:NESSIE_DB_URL = $env:DATABASE_URL
  $baselineDatabaseUrl = $env:DATABASE_URL
  $env:K16_PREFLIGHT = $null
  $env:K16_IDLE_CHECK = '1'
  Push-Location (Join-Path $repo 'worker')
  try {
    & node --import tsx test-harness/memory-catalogue/k16-live.ts
    if ($LASTEXITCODE) { throw 'Shared database activity prevents restarting the observer' }
    if ($FixtureDatabase) {
      $env:K16_SELECTED_FIXTURE = $FixtureDatabase
      $env:DATABASE_URL = $env:K16_FIXTURE_DATABASE_URL
      $env:NESSIE_DB_URL = $env:DATABASE_URL
      & node --import tsx test-harness/memory-catalogue/k16-live.ts
      if ($LASTEXITCODE) { throw 'The selected fixture database is busy or unavailable' }
    }
  } finally {
    Pop-Location
    $env:K16_IDLE_CHECK = $null
    $env:K16_SELECTED_FIXTURE = $null
    $env:DATABASE_URL = $baselineDatabaseUrl
    $env:NESSIE_DB_URL = $baselineDatabaseUrl
  }
  # Resolve the active tree even when an earlier operator restart left a stale PID receipt.
  $old = $null
  $listener = (Get-NetTCPConnection -LocalPort 15454 -State Listen | Select-Object -First 1).OwningProcess
  for ($depth = 0; $depth -lt 16 -and $listener -gt 1; $depth++) {
    $process = Get-CimInstance Win32_Process -Filter "ProcessId=$listener"
    if (!$process) { break }
    $command = $process.CommandLine.Replace('\','/')
    $launcher = [regex]::Escape($originalEntry.Replace('\','/'))
    if ($process.Name -in @('pwsh.exe', 'powershell.exe') -and $command -match ('(?i)(?:^|\s)-File\s+"?' + $launcher + '(?:"|\s|$)')) {
      $old = $process.ProcessId
      break
    }
    $listener = $process.ParentProcessId
  }
  if (!$old) { throw 'No active listener ancestor is the exact original operator launcher.' }
  $bankName = if ($MemoryOnly) { 'k16-memory-only-bank.ts' }
    elseif ($Transfer) { 'k16-transfer-bank.ts' } else { 'k16-bank.ts' }
  [ordered]@{ bank = $bankName; runnerRevision = $revision; runtimeRevision = $appHead; model = $health.model;
    embeddedWorker = $workerEntry; recallModuleHashes = $recallModules;
    database = if ($FixtureDatabase) { $FixtureDatabase } else { ([uri]$baselineDatabaseUrl).AbsolutePath.TrimStart('/') };
    restoreRevision = (git -C $baseline rev-parse HEAD).Trim();
    machine = 'Maxis'; retrieval = 'native hybrid with Jina'; effort = 'low'; startedAt = [DateTimeOffset]::UtcNow.ToString('o');
    bankSha256 = (Get-FileHash -LiteralPath (Join-Path $repo "worker/test-harness/memory-catalogue/$bankName")).Hash
  } | ConvertTo-Json | Set-Content -LiteralPath $receipt

  taskkill.exe /PID $old /T /F | Out-Null
  if ($LASTEXITCODE) { throw 'Could not stop the idle shared API to install the observer.' }
  $observed = $null
  try {
    if ($FixtureDatabase) {
      $env:K16_SELECTED_FIXTURE = $FixtureDatabase
      $env:DATABASE_URL = $env:K16_FIXTURE_DATABASE_URL
      $env:NESSIE_DB_URL = $env:DATABASE_URL
    }
    $observed = Start-Api (Join-Path $PSScriptRoot 'start-k16-observed-api.ps1') 'observed-api' @('-SharedRuntime', $runtime, '-AppCheckout', $appRoot)
    Wait-Ready $observed 'observed'
    $env:K16_MAXIS_LEASE = 'held'
    New-Item -ItemType File (Join-Path $env:K16_LIVE_RECEIPTS 'provider.jsonl.armed') | Out-Null
    Push-Location (Join-Path $repo 'worker')
    try {
      & node --import tsx test-harness/memory-catalogue/k16-live.ts *> (Join-Path $env:K16_LIVE_RECEIPTS 'native.log')
      if ($LASTEXITCODE) { throw 'K16 did not pass every arm. Inspect observations.jsonl and native.log.' }
    } finally { Pop-Location }
  } finally {
    $env:K16_MAXIS_LEASE = $null
    $env:K16_SELECTED_FIXTURE = $null
    $env:DATABASE_URL = $baselineDatabaseUrl
    $env:NESSIE_DB_URL = $baselineDatabaseUrl
    if ($observed -and !$observed.HasExited) { taskkill.exe /PID $observed.Id /T /F | Out-Null }
    $restored = Start-Api $originalEntry 'restored-api' @()
    $restored.Id | Set-Content -LiteralPath $pidFile
    Wait-Ready $restored 'restored'
  }
}
