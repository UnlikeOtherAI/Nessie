param([ValidateSet('before', 'after', 'type', 'unit')][string]$Mode = 'after')
$ErrorActionPreference = 'Stop'
if ($env:COMPUTERNAME -ne 'MAXIS') { throw 'Finance verification must run on Maxis.' }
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
  if ($Mode -eq 'type') {
    pnpm exec tsc --noEmit --strict --skipLibCheck --module ESNext --moduleResolution Bundler --target ES2023 `
      --esModuleInterop --resolveJsonModule admin/test/finance-session-invoice-delivery.test.ts
  } elseif ($Mode -eq 'unit') {
    $env:DATABASE_URL = 'postgresql://dummy:dummy@127.0.0.1:6820/finance_no_database'
    pnpm exec turbo run test:finance-session --filter=@nessie/admin --concurrency=2
  } else {
    if (Get-NetTCPConnection -LocalPort 6820,6821 -State Listen -ErrorAction SilentlyContinue) {
      throw 'An assigned fixture port is in use; no existing process was stopped.'
    }
    $env:NAV_E2E_ADMIN_PORT = '6821'
    $env:NAV_E2E_API_PORT = '6820'
    $env:CHROMIUM_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
    $env:FINANCE_INVOICE_PHASE = $Mode
    node admin/e2e/finance-mock/page-finishing/15-invoice-delivery.mjs
  }
  if ($LASTEXITCODE -ne 0) { throw "Invoice delivery $Mode verification exited $LASTEXITCODE" }
} finally {
  if ($acquired) { $verificationLock.ReleaseMutex() }
  $verificationLock.Dispose()
}
