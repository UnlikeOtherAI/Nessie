param([ValidateSet('before', 'after', 'checks')][string]$Mode = 'after')
$ErrorActionPreference = 'Stop'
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
  $env:FINANCE_EVIDENCE_DIR = "D:/BuildArtifacts/nessie/finance-completeness-20261107/page-finishing/01-home-access/$Mode"
  if ($Mode -eq 'checks') {
    New-Item -ItemType Directory -Force -Path $env:FINANCE_EVIDENCE_DIR | Out-Null
    $env:DATABASE_URL = 'postgresql://finance_dummy:finance_dummy@127.0.0.1:1/finance_no_database'
    pnpm exec turbo run test:finance-session --filter=@nessie/admin --concurrency=1
    if ($LASTEXITCODE -ne 0) { throw 'Finance units failed' }
    pnpm exec tsc --noEmit --strict --skipLibCheck --module ESNext --moduleResolution Bundler --target ES2023 `
      --jsx react-jsx --esModuleInterop --resolveJsonModule admin/test/finance-session-home-access-finishing.test.ts
    if ($LASTEXITCODE -ne 0) { throw 'Scoped Finance types failed' }
  } else {
    if (Get-NetTCPConnection -LocalPort 6800,6801 -State Listen -ErrorAction SilentlyContinue) {
      throw 'An assigned port is in use; no existing process was stopped.'
    }
    $env:NAV_E2E_ADMIN_PORT = '6801'
    $env:NAV_E2E_API_PORT = '6800'
    $env:CHROMIUM_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
    $env:FINANCE_HOME_ACCESS_BASE = if ($Mode -eq 'before') { '1' } else { '0' }
    node admin/e2e/finance-mock/page-finishing/01-home-access.mjs
    if ($LASTEXITCODE -ne 0) { throw "Finance $Mode journey failed" }
  }
} finally {
  if ($acquired) { $verificationLock.ReleaseMutex() }
  $verificationLock.Dispose()
}
