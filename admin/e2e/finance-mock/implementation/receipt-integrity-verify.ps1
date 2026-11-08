param([ValidateSet('before', 'after', 'types')][string]$Mode = 'types')
$ErrorActionPreference = 'Stop'
$verificationMutex = [Threading.Mutex]::new($false, 'Local\NessieFinanceVerification')
$acquired = $false
try {
  while (-not $acquired) {
    try { $acquired = $verificationMutex.WaitOne(50000) }
    catch [Threading.AbandonedMutexException] { $acquired = $true }
    if (-not $acquired) { Write-Output 'Receipt integrity: waiting for shared Finance verification mutex (50 seconds).' }
  }
  Get-CimInstance Win32_OperatingSystem | Format-List FreePhysicalMemory
  Get-CimInstance Win32_Processor | Format-List LoadPercentage
  $env:NODE_OPTIONS = '--max-old-space-size=5120'
  if ($Mode -eq 'types') {
    pnpm exec tsc -p admin/e2e/finance-mock/implementation/receipt-integrity.tsconfig.json
  } else {
    if (Get-NetTCPConnection -LocalPort 6844,6845 -State Listen -ErrorAction SilentlyContinue) {
      throw 'Receipt integrity ports 6844/6845 are occupied; no existing service was touched.'
    }
    $env:NAV_E2E_ADMIN_PORT = '6845'; $env:NAV_E2E_API_PORT = '6844'
    $env:NESSIE_ADMIN_PORT = '6845'; $env:NESSIE_API_PORT = '6844'
    $env:NESSIE_UI_CATALOG_E2E_FIXTURE = '1'
    $env:NAV_E2E_HEADED = '0'
    $env:CHROMIUM_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
    $env:FINANCE_RECEIPT_INTEGRITY_BASE = if ($Mode -eq 'before') { '1' } else { '0' }
    node admin/e2e/finance-mock/implementation/receipt-integrity.mjs
  }
  if ($LASTEXITCODE -ne 0) { throw "Receipt integrity $Mode verification exited $LASTEXITCODE" }
} finally {
  if ($acquired) { $verificationMutex.ReleaseMutex() }
  $verificationMutex.Dispose()
}
