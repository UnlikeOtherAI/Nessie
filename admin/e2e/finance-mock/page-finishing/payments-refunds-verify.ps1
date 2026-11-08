param([ValidateSet('before', 'after', 'type', 'unit', 'gates')][string]$Mode = 'after')
$ErrorActionPreference = 'Stop'
$verificationMutex = [Threading.Mutex]::new($false, 'Local\NessieFinanceVerification')
$acquired = $false
try {
  while (-not $acquired) {
    try { $acquired = $verificationMutex.WaitOne(50000) }
    catch [Threading.AbandonedMutexException] { $acquired = $true }
    if (-not $acquired) { Write-Output 'Waiting for Finance verification slot (50 seconds).' }
  }
  if ($env:COMPUTERNAME -ne 'MAXIS') { throw 'Run Finance verification on Maxis.' }
  Get-CimInstance Win32_OperatingSystem | ForEach-Object { 'Free RAM GiB: ' + ($_.FreePhysicalMemory / 1MB) }
  Get-CimInstance Win32_Processor | Select-Object LoadPercentage
  if ($Mode -eq 'type') {
    pnpm exec tsc --noEmit --strict --skipLibCheck --module ESNext --moduleResolution Bundler --target ES2023 `
      --jsx react-jsx --esModuleInterop --resolveJsonModule admin/test/finance-session-payment-presentation.test.ts
  } elseif ($Mode -eq 'unit') {
    $env:DATABASE_URL = 'postgresql://unused:unused@127.0.0.1:1/finance_no_database'
    pnpm exec turbo run test:finance-session --filter=@nessie/admin --concurrency=2
  } elseif ($Mode -eq 'gates') {
    pnpm exec eslint admin/src/components/features/finance/payment-task-presentation.ts `
      admin/src/components/features/finance/finance-record-presentation.ts `
      admin/src/components/features/finance/cash-integrity-presentation.ts `
      admin/test/finance-session-payment-presentation.test.ts admin/e2e/finance-mock/page-finishing/*.mjs --max-warnings 0
    if ($LASTEXITCODE -ne 0) { throw 'Scoped ESLint failed.' }
    pnpm lint:translations
    if ($LASTEXITCODE -ne 0) { throw 'Translation lint failed.' }
    pnpm lint:navigation-surfaces
    if ($LASTEXITCODE -ne 0) { throw 'Navigation lint failed.' }
    node admin/scripts/finance-mock-source.mjs --check
  } else {
    if (Get-NetTCPConnection -LocalPort 6823,6822 -State Listen -ErrorAction SilentlyContinue) {
      throw 'An assigned port is occupied; no existing process was stopped.'
    }
    $env:NAV_E2E_ADMIN_PORT = '6823'
    $env:NAV_E2E_API_PORT = '6822'
    $env:CHROMIUM_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
    $env:NAV_E2E_HEADED = '0'
    $env:FINANCE_PAYMENT_PHASE = $Mode
    if (-not $env:FINANCE_EVIDENCE_DIR) {
      $env:FINANCE_EVIDENCE_DIR = 'D:/BuildArtifacts/nessie/finance-completeness-20261107/page-finishing/payments-refunds'
    }
    node admin/e2e/finance-mock/page-finishing/payments-refunds.mjs
  }
  if ($LASTEXITCODE -ne 0) { throw "Finance $Mode verification exited $LASTEXITCODE" }
} finally {
  if ($acquired) { $verificationMutex.ReleaseMutex() }
  $verificationMutex.Dispose()
}
