[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$CoordinatorRoot,
  [Parameter(Mandatory)][string]$Historical,
  [Parameter(Mandatory)][string]$Output,
  [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{40}$')][string]$ExpectedRevision,
  [ValidatePattern('^nessie_learning_replay_[a-z0-9_]+$')][string]$FixtureDatabase
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot -Parent
$controlRoot = (Resolve-Path -LiteralPath $CoordinatorRoot).Path
$historyPath = (Resolve-Path -LiteralPath $Historical).Path
$receiptPath = [IO.Path]::GetFullPath($Output)
$databaseProfile = Join-Path $controlRoot 'private/learning-contract-db.json'
$guard = Join-Path $controlRoot 'learning-qualification-a8aa75e0/loopback-only.cjs'
# Node treats backslashes inside quoted NODE_OPTIONS values as escapes.
$guardOption = '--require="' + $guard.Replace('\', '/') + '"'
if (Test-Path -LiteralPath $receiptPath) { throw 'Use a new receipt directory.' }
$repoPrefix = [IO.Path]::GetFullPath($repo).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
if ($receiptPath.StartsWith($repoPrefix, [StringComparison]::OrdinalIgnoreCase)) { throw 'Keep the receipts outside the checkout.' }
if (!(Test-Path -LiteralPath $guard) -or !(Test-Path -LiteralPath $databaseProfile)) {
  throw 'The established synthetic database profile and local transport guard are required.'
}
if (!$env:NESSIE_EMBEDDING_API_KEY) { throw 'Load the authorized synthetic Ledger embedding credential before the lease.' }

function Confirm-Revision {
  if ((git -C $repo rev-parse HEAD).Trim() -ne $ExpectedRevision -or (git -C $repo status --porcelain)) {
    throw 'The checkout must be clean at the requested revision.'
  }
}

function Get-LocalReader {
  $health = curl.exe -fsS --connect-timeout 3 --max-time 5 --noproxy '*' http://127.0.0.1:18080/health | ConvertFrom-Json
  if ($LASTEXITCODE -ne 0 -or !$health.loaded -or $health.model -ne 'Qwen4-35B-A3B-UD-Q4_K_M') {
    throw 'The registered loopback Strata model is unavailable.'
  }
  $listener = Get-NetTCPConnection -LocalAddress '127.0.0.1' -LocalPort 18080 -State Listen
  if (@($listener).Count -ne 1) { throw 'Exactly one established Strata listener is required.' }
  [pscustomobject]@{ Model = $health.model; Pid = $listener.OwningProcess; Endpoint = 'http://127.0.0.1:18080/v1' }
}

Confirm-Revision
& (Join-Path $controlRoot 'run-local-eval.ps1') -Coordinator Maxis -Action {
  Confirm-Revision
  New-Item -ItemType Directory -Path $receiptPath | Out-Null
  $originalDatabaseUrl = (Get-Content -Raw -LiteralPath $databaseProfile | ConvertFrom-Json).DATABASE_URL
  $readerDatabaseUrl = $originalDatabaseUrl
  if ($FixtureDatabase) {
    $profile = [UriBuilder]::new($originalDatabaseUrl)
    if ($profile.Scheme -ne 'postgresql' -or $profile.Host -ne '127.0.0.1' -or $profile.Query -or $profile.Fragment) {
      throw 'A replay copy requires the original loopback database profile.'
    }
    $profile.Path = $FixtureDatabase
    $readerDatabaseUrl = $profile.Uri.AbsoluteUri
  }
  $env:NESSIE_RETRIEVAL_LEASE = 'held'
  $priorNodeOptions = $env:NODE_OPTIONS
  $priorProxy = @{}
  foreach ($key in @('HTTP_PROXY','HTTPS_PROXY','ALL_PROXY')) {
    $priorProxy[$key] = [Environment]::GetEnvironmentVariable($key, 'Process')
    [Environment]::SetEnvironmentVariable($key, $null, 'Process')
  }
  Push-Location (Join-Path $repo 'worker')
  $previousDatabaseUrl = $env:DATABASE_URL
  try {
    $env:DATABASE_URL = $readerDatabaseUrl
    $env:NODE_OPTIONS = $guardOption
    $plan = Join-Path $receiptPath 'frozen-plan.json'
    & node --import tsx test-harness/learning/freeze-retrieval-comparison.ts --historical $historyPath --output $plan
    if ($LASTEXITCODE -ne 0) { throw 'Read-only historical qualification failed before any provider request.' }
    $planHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $plan).Hash.ToLowerInvariant()
    $argsForReplay = @('--historical', $historyPath, '--plan', $plan, '--planSha256', $planHash, '--output', $receiptPath)
    Confirm-Revision
    # This phase uses its own exact Jina route guard. The next phase restores the socket-level loopback guard.
    $env:NODE_OPTIONS = $null
    & node --import tsx test-harness/learning/retrieval-replay.ts --phase probe @argsForReplay
    if ($LASTEXITCODE -ne 0) { throw 'The fixed-query replay or one of its controls failed. Read probe-receipt.json.' }
    $probe = Get-Content -Raw -LiteralPath (Join-Path $receiptPath 'probe-receipt.json') | ConvertFrom-Json
    if ($probe.state -eq 'no_hybrid_discovery') { return }
    if ($probe.state -ne 'complete') { throw 'The fixed-query replay did not establish a live starting state.' }
    Confirm-Revision
    $before = Get-LocalReader
    $before | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $receiptPath 'model-before.json')
    $env:NODE_OPTIONS = $guardOption
    try {
      & node --import tsx test-harness/learning/retrieval-replay.ts --phase evaluate @argsForReplay
      if ($LASTEXITCODE -ne 0) { throw 'The held-out replay halted. Read evaluate-receipt.json.' }
    } finally {
      $after = Get-LocalReader
      $after | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $receiptPath 'model-after.json')
      if ($before.Pid -ne $after.Pid -or $before.Model -ne $after.Model) { throw 'The original Strata listener changed.' }
    }
    Confirm-Revision
  } finally {
    Pop-Location
    $env:DATABASE_URL = $previousDatabaseUrl
    $env:NODE_OPTIONS = $priorNodeOptions
    $env:NESSIE_RETRIEVAL_LEASE = $null
    foreach ($key in $priorProxy.Keys) { [Environment]::SetEnvironmentVariable($key, $priorProxy[$key], 'Process') }
  }
}
