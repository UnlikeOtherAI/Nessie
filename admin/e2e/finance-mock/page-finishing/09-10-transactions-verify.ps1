param([ValidateSet('before', 'after', 'type')][string]$Mode = 'after')
$ErrorActionPreference = 'Stop'
$verificationMutex = [Threading.Mutex]::new($false, 'Local\NessieFinanceVerification')
$acquired = $false
try {
  while (-not $acquired) {
    try { $acquired = $verificationMutex.WaitOne(50000) }
    catch [Threading.AbandonedMutexException] { $acquired = $true }
    if (-not $acquired) { Write-Output 'Waiting for Finance verification mutex (50 seconds).' }
  }
  Get-CimInstance Win32_OperatingSystem | ForEach-Object {
    Write-Output ('Maxis free RAM: {0:N1} GiB' -f ($_.FreePhysicalMemory / 1MB))
  }
  Get-CimInstance Win32_Processor | ForEach-Object { Write-Output ('CPU load: {0}%' -f $_.LoadPercentage) }
  if ($Mode -eq 'type') {
    $config = @{
      extends = '../admin/tsconfig.json'
      compilerOptions = @{
        baseUrl = '..'
        types = @('vite/client', 'node')
        paths = @{
          '@nessie/executor-protocol' = @('executor/packages/protocol/src/index.ts')
          '@nessie/executor-protocol/*' = @('executor/packages/protocol/src/*.ts')
          '@unlikeotherai/billing-statement-protocol' = @('packages/billing-statement-protocol/src/index.ts')
        }
      }
      include = @('../admin/src/components/features/finance/FinanceMockScreen.tsx',
        '../admin/src/pages/FinancePage.tsx', '../admin/test/finance-session-transaction-finishing.test.ts')
      exclude = @()
    }
    New-Item -ItemType Directory -Force .artifacts | Out-Null
    $config | ConvertTo-Json -Depth 8 | Set-Content .artifacts/transaction-finishing-typecheck.json
    node --max-old-space-size=5120 node_modules/typescript/bin/tsc -p .artifacts/transaction-finishing-typecheck.json
  } else {
    if (Get-NetTCPConnection -LocalPort 6815 -State Listen -ErrorAction SilentlyContinue) {
      throw 'Port 6815 is already listening; no existing process was stopped.'
    }
    $env:NAV_E2E_ADMIN_PORT = '6815'
    $env:NAV_E2E_API_PORT = '6814'
    $env:NESSIE_UI_CATALOG_E2E_FIXTURE = '1'
    $env:CHROMIUM_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
    $env:FINANCE_TRANSACTIONS_BASE = if ($Mode -eq 'before') { '1' } else { '0' }
    $env:FINANCE_EVIDENCE_DIR = "D:/BuildArtifacts/nessie/finance-completeness-20261107/page-finishing/09-10-transactions/$Mode"
    node admin/e2e/finance-mock/page-finishing/09-10-transactions.mjs
  }
  if ($LASTEXITCODE -ne 0) { throw "Finance transactions $Mode verification exited $LASTEXITCODE" }
} finally {
  if ($acquired) { $verificationMutex.ReleaseMutex() }
  $verificationMutex.Dispose()
}
