param([ValidateSet('type', 'browser')][string]$Mode = 'type')
$ErrorActionPreference = 'Stop'
$verificationMutex = [Threading.Mutex]::new($false, 'Local\NessieFinanceVerification')
$acquired = $false
try {
  while (-not $acquired) {
    try { $acquired = $verificationMutex.WaitOne(60000) }
    catch [Threading.AbandonedMutexException] { $acquired = $true }
    if (-not $acquired) { Write-Output 'Waiting for the Finance verification mutex.' }
  }
  Get-CimInstance Win32_OperatingSystem | Format-List FreePhysicalMemory
  Get-CimInstance Win32_Processor | Format-List LoadPercentage
  if ($Mode -eq 'type') {
    pnpm exec tsc --noEmit --strict --skipLibCheck --target ES2022 --module ESNext --moduleResolution Bundler `
      --esModuleInterop --resolveJsonModule admin/src/components/features/finance/finance-transition.ts `
      admin/src/components/features/finance/finance-record-presentation.ts admin/test/finance-session-cash-joins.test.ts
  } else {
    $env:NESSIE_ADMIN_PORT = '6661'
    $env:NESSIE_API_PORT = '6660'
    $env:NESSIE_UI_CATALOG_E2E_FIXTURE = '1'
    $env:CHROMIUM_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
    if (Get-NetTCPConnection -LocalPort 6661,6660 -State Listen -ErrorAction SilentlyContinue) {
      throw 'A proposed Finance fixture port is already listening.'
    }
    node admin/e2e/finance-mock/implementation/cash-joins.mjs
  }
  if ($LASTEXITCODE -ne 0) { throw "Finance $Mode check exited $LASTEXITCODE" }
} finally {
  if ($acquired) { $verificationMutex.ReleaseMutex() }
  $verificationMutex.Dispose()
}
