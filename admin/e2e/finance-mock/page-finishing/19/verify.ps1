param([ValidateSet('before', 'after', 'type')][string]$Mode = 'after')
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
  $env:NODE_OPTIONS = '--max-old-space-size=5120'
  if ($Mode -ne 'before') {
    pnpm exec tsc --project admin/e2e/finance-mock/page-finishing/19/tsconfig.json
    if ($LASTEXITCODE -ne 0) { throw "Finance group 19 type check exited $LASTEXITCODE" }
  }
  if ($Mode -ne 'type') {
    if (Get-NetTCPConnection -LocalPort 6829 -State Listen -ErrorAction SilentlyContinue) {
      throw 'Port 6829 is occupied; no existing process was stopped.'
    }
    $env:NAV_E2E_ADMIN_PORT = '6829'
    $env:NAV_E2E_API_PORT = '6828'
    $env:CHROMIUM_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
    $phases = if ($Mode -eq 'after') { @('before', 'after') } else { @('before') }
    foreach ($phase in $phases) {
      $env:FINANCE_19_PHASE = $phase
      node admin/e2e/finance-mock/page-finishing/19/run.mjs
      if ($LASTEXITCODE -ne 0) { throw "Finance group 19 $phase browser check exited $LASTEXITCODE" }
    }
  }
  if ($LASTEXITCODE -ne 0) { throw "Finance group 19 $Mode exited $LASTEXITCODE" }
} finally {
  if ($acquired) { $verificationLock.ReleaseMutex() }
  $verificationLock.Dispose()
}
