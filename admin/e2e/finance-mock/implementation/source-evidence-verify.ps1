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
    pnpm exec tsc --noEmit --strict --skipLibCheck --module ESNext --moduleResolution Bundler --target ES2023 `
      --jsx react-jsx --esModuleInterop --resolveJsonModule admin/test/finance-session-source-evidence.test.ts
  } else {
    if (Get-NetTCPConnection -LocalPort 6810,6811 -State Listen -ErrorAction SilentlyContinue) {
      throw 'A proposed fixture port is in use. No process was stopped.'
    }
    $env:NAV_E2E_ADMIN_PORT = '6811'
    $env:NAV_E2E_API_PORT = '6810'
    $env:CHROMIUM_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
    $env:FINANCE_SOURCE_BASE = if ($Mode -eq 'before') { '1' } else { '0' }
    node admin/e2e/finance-mock/implementation/source-evidence.mjs
  }
  if ($LASTEXITCODE -ne 0) { throw "Finance $Mode verification exited $LASTEXITCODE" }
} finally {
  if ($acquired) { $verificationLock.ReleaseMutex() }
  $verificationLock.Dispose()
}
