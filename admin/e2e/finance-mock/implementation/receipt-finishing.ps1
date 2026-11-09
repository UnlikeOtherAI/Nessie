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
  Get-CimInstance Win32_OperatingSystem | Select-Object FreePhysicalMemory
  Get-CimInstance Win32_Processor | Select-Object LoadPercentage
  if ($Mode -in @('type', 'after')) {
    pnpm exec tsc --noEmit --strict --skipLibCheck --target ES2022 --module ESNext --moduleResolution Bundler `
      --esModuleInterop --resolveJsonModule admin/test/finance-session-receipt-finishing.test.ts
    if ($LASTEXITCODE -ne 0) { throw "Receipt finishing type check exited $LASTEXITCODE" }
  }
  if ($Mode -ne 'type') {
    if (Get-NetTCPConnection -LocalPort 6804,6805 -State Listen -ErrorAction SilentlyContinue) {
      throw 'An owned fixture port is already listening; no other process was stopped.'
    }
    $env:NAV_E2E_ADMIN_PORT = '6805'
    $env:NAV_E2E_API_PORT = '6804'
    $env:CHROMIUM_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
    $env:FINANCE_RECEIPT_BASE = if ($Mode -eq 'before') { '1' } else { '0' }
    $env:FINANCE_EVIDENCE_DIR = Join-Path 'D:/BuildArtifacts/nessie/finance-completeness-20261107/page-finishing/03-04-receipt-decisions' $Mode
    node admin/e2e/finance-mock/implementation/receipt-finishing.mjs
  }
  if ($LASTEXITCODE -ne 0) { throw "Receipt finishing $Mode exited $LASTEXITCODE" }
} finally {
  if ($acquired) { $verificationMutex.ReleaseMutex() }
  $verificationMutex.Dispose()
}
