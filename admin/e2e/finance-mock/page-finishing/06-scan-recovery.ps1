param([ValidateSet('before', 'after', 'type', 'unit')][string]$Mode = 'after')
$ErrorActionPreference = 'Stop'
$verificationLock = [Threading.Mutex]::new($false, 'Local\NessieFinanceVerification')
$acquired = $false
try {
  while (-not $acquired) {
    try { $acquired = $verificationLock.WaitOne(50000) }
    catch [Threading.AbandonedMutexException] { $acquired = $true }
    if (-not $acquired) { Write-Output 'Waiting for Finance verification mutex (50 seconds).' }
  }
  Write-Output "Acquired Finance verification mutex on $env:COMPUTERNAME for scan recovery $Mode."
  Get-CimInstance Win32_OperatingSystem | ForEach-Object {
    Write-Output ('Free RAM: {0:N1} GiB' -f ($_.FreePhysicalMemory / 1MB))
  }
  Get-CimInstance Win32_Processor | ForEach-Object { Write-Output ('CPU load: {0}%' -f $_.LoadPercentage) }
  $env:NODE_OPTIONS = '--max-old-space-size=5120'
  if ($Mode -eq 'type') {
    node admin/e2e/finance-mock/page-finishing/06-type.mjs
  } elseif ($Mode -eq 'unit') {
    $env:DATABASE_URL = 'postgresql://dummy:dummy@127.0.0.1:6808/finance_no_database_coverage'
    pnpm exec turbo run test:finance-session --filter=@nessie/admin --concurrency=1
  } else {
    if (Get-NetTCPConnection -LocalPort 6808,6809 -State Listen -ErrorAction SilentlyContinue) {
      throw 'Scan recovery port is in use; no existing process was stopped.'
    }
    $env:NAV_E2E_ADMIN_PORT = '6809'
    $env:NAV_E2E_API_PORT = '6808'
    $env:CHROMIUM_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
    $env:FINANCE_SCAN_BASE = if ($Mode -eq 'before') { '1' } else { '0' }
    node admin/e2e/finance-mock/page-finishing/06-scan-recovery.mjs
  }
  if ($LASTEXITCODE -ne 0) { throw "Scan recovery $Mode exited $LASTEXITCODE" }
} finally {
  if ($acquired) { $verificationLock.ReleaseMutex() }
  $verificationLock.Dispose()
}
