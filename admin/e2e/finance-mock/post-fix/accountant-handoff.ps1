param([ValidateSet('types', 'before', 'after')][string]$Mode = 'types')
$ErrorActionPreference = 'Stop'
$verificationMutex = [Threading.Mutex]::new($false, 'Local\NessieFinanceVerification')
$acquired = $false
try {
  while (-not $acquired) {
    try { $acquired = $verificationMutex.WaitOne(50000) }
    catch [Threading.AbandonedMutexException] { $acquired = $true }
    if (-not $acquired) { Write-Output 'Waiting for the Finance verification mutex.' }
  }
  Get-CimInstance Win32_OperatingSystem | Format-List FreePhysicalMemory
  Get-CimInstance Win32_Processor | Format-List LoadPercentage
  if ($Mode -eq 'types') {
    pnpm exec tsc --noEmit --strict --skipLibCheck --target ES2022 --module ESNext --moduleResolution Bundler `
      --esModuleInterop --resolveJsonModule admin/src/components/features/finance/finance-transition.ts `
      admin/src/components/features/finance/finance-record-presentation.ts admin/test/finance-session-accountant-handoff.test.ts
  } else {
    if (Get-NetTCPConnection -LocalPort 6854,6855 -State Listen -ErrorAction SilentlyContinue) {
      throw 'An assigned Finance verification port is already listening.'
    }
    $env:NESSIE_ADMIN_PORT = '6855'
    $env:NESSIE_API_PORT = '6854'
    $env:NESSIE_UI_CATALOG_E2E_FIXTURE = '1'
    $env:CHROMIUM_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
    $env:FINANCE_HANDOFF_BASE = if ($Mode -eq 'before') { '1' } else { '0' }
    node --import tsx admin/e2e/finance-mock/post-fix/accountant-handoff.mjs
  }
  if ($LASTEXITCODE -ne 0) { throw "Finance credit-documents $Mode check exited $LASTEXITCODE" }
} finally {
  if ($acquired) { $verificationMutex.ReleaseMutex() }
  $verificationMutex.Dispose()
}
