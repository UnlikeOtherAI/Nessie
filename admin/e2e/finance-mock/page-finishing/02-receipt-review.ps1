param([ValidateSet('before', 'after', 'type')][string]$Mode = 'before')
$ErrorActionPreference = 'Stop'
$verificationMutex = [Threading.Mutex]::new($false, 'Local\NessieFinanceVerification')
$acquired = $false
try {
  while (-not $acquired) {
    try { $acquired = $verificationMutex.WaitOne(50000) }
    catch [Threading.AbandonedMutexException] { $acquired = $true }
    if (-not $acquired) { Write-Output 'Waiting for Finance verification mutex (50 seconds).' }
  }
  Write-Output ('Acquired Finance verification mutex on ' + $env:COMPUTERNAME)
  Get-CimInstance Win32_OperatingSystem | Format-List FreePhysicalMemory
  Get-CimInstance Win32_Processor | Format-List LoadPercentage
  $env:NODE_OPTIONS = '--max-old-space-size=5120'
  if ($Mode -eq 'type') {
    pnpm exec tsc --noEmit --strict --skipLibCheck --target ES2023 --module ESNext --moduleResolution Bundler `
      --esModuleInterop --resolveJsonModule admin/test/finance-session-receipt-presentation.test.ts
  } else {
    if (Get-NetTCPConnection -LocalPort 6802,6803 -State Listen -ErrorAction SilentlyContinue) {
      throw 'An assigned receipt verification port is occupied; no other service was stopped.'
    }
    $env:NAV_E2E_ADMIN_PORT = '6803'
    $env:NAV_E2E_API_PORT = '6802'
    $env:NESSIE_ADMIN_PORT = '6803'
    $env:NESSIE_API_PORT = '6802'
    $env:NESSIE_UI_CATALOG_E2E_FIXTURE = '1'
    $env:CHROMIUM_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
    $env:FINANCE_RECEIPT_BASE = if ($Mode -eq 'before') { '1' } else { '0' }
    $env:FINANCE_EVIDENCE_DIR = "D:/BuildArtifacts/nessie/finance-completeness-20261107/page-finishing/02-receipt-review/$Mode"
    node admin/e2e/finance-mock/page-finishing/02-receipt-review.mjs
  }
  if ($LASTEXITCODE -ne 0) { throw "Receipt $Mode verification exited $LASTEXITCODE" }
} finally {
  if ($acquired) { $verificationMutex.ReleaseMutex() }
  $verificationMutex.Dispose()
}
