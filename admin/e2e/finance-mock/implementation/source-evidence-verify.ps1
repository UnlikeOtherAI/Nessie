param([ValidateSet('before', 'after', 'type')][string]$Mode = 'after')
$ErrorActionPreference = 'Stop'
if ($env:COMPUTERNAME -ne 'MAXIS') { throw 'Finance verification runs on Maxis.' }
$verificationLock = [Threading.Mutex]::new($false, 'Local\NessieFinanceVerification')
$acquired = $false
try {
  while (-not $acquired) {
    try { $acquired = $verificationLock.WaitOne(50000) }
    catch [Threading.AbandonedMutexException] { $acquired = $true }
    if (-not $acquired) { Write-Output 'Waiting for Finance verification mutex (50 seconds).' }
  }
  Get-CimInstance Win32_OperatingSystem | ForEach-Object {
    Write-Output ('Maxis free RAM: {0:N1} GiB' -f ($_.FreePhysicalMemory / 1MB))
  }
  Get-CimInstance Win32_Processor | ForEach-Object { Write-Output ('CPU load: {0}%' -f $_.LoadPercentage) }
  $env:NODE_OPTIONS = '--max-old-space-size=5120'
  if ($Mode -eq 'type') {
    $sourceRoot = (Get-Location).Path.Replace('\', '/')
    $sourceAliases = @{}
    foreach ($package in @('client-core', 'schemas', 'screen-bar', 'site-agent-browser', 'config', 'website-chat')) {
      $sourceAliases["@nessie/$package"] = @("$sourceRoot/packages/$package/src/index.ts")
    }
    $sourceAliases['@nessie/schemas/*'] = @("$sourceRoot/packages/schemas/src/*.ts")
    $sourceAliases['@nessie/executor-protocol'] = @("$sourceRoot/executor/packages/protocol/src/index.ts")
    $sourceAliases['@nessie/executor-protocol/*'] = @("$sourceRoot/executor/packages/protocol/src/*.ts")
    $sourceAliases['@unlikeotherai/billing-statement-protocol'] = @("$sourceRoot/packages/billing-statement-protocol/src/index.ts")
    $typeConfig = "$sourceRoot/admin/node_modules/.source-evidence.tsconfig.json"
    New-Item -ItemType Directory -Force -Path "$sourceRoot/admin/node_modules" | Out-Null
    @{
      extends = '../tsconfig.json'
      compilerOptions = @{ strict = $true; skipLibCheck = $true; target = 'ES2023'; paths = $sourceAliases; types = @('vite/client', 'node') }
      include = @()
      files = @("$sourceRoot/admin/src/components/features/finance/FinanceMockScreen.tsx",
        "$sourceRoot/admin/src/pages/FinancePage.tsx", "$sourceRoot/admin/test/finance-session-source-evidence.test.ts")
    } | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $typeConfig -Encoding utf8
    pnpm exec tsc -p $typeConfig
  } else {
    if (Get-NetTCPConnection -LocalPort 6810,6811 -State Listen -ErrorAction SilentlyContinue) {
      throw 'A proposed fixture port is in use. No process was stopped.'
    }
    $env:NAV_E2E_ADMIN_PORT = '6811'
    $env:NAV_E2E_API_PORT = '6810'
    $env:CHROMIUM_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
    $env:FINANCE_SOURCE_BASE = if ($Mode -eq 'before') { '1' } else { '0' }
    if (-not $env:FINANCE_EVIDENCE_DIR) {
      $env:FINANCE_EVIDENCE_DIR = "D:/BuildArtifacts/nessie/finance-completeness-20261107/implementation/source-evidence/$Mode"
    }
    node admin/e2e/finance-mock/implementation/source-evidence.mjs
  }
  if ($LASTEXITCODE -ne 0) { throw "Finance $Mode verification exited $LASTEXITCODE" }
} finally {
  if ($acquired) { $verificationLock.ReleaseMutex() }
  $verificationLock.Dispose()
}
