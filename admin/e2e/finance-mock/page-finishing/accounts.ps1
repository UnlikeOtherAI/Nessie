param([ValidateSet('before', 'after', 'checks')][string]$Mode = 'after')
$ErrorActionPreference = 'Stop'
if ($env:COMPUTERNAME -ne 'MAXIS') { throw 'Finance verification runs on Maxis.' }
$gate = [Threading.Mutex]::new($false, 'Local\NessieFinanceVerification')
$acquired = $false
try {
  while (-not $acquired) {
    try { $acquired = $gate.WaitOne(50000) }
    catch [Threading.AbandonedMutexException] { $acquired = $true }
    if (-not $acquired) { Write-Output 'Accounts: waiting for Finance verification mutex (50 seconds).' }
  }
  Get-CimInstance Win32_Processor | ForEach-Object { Write-Output "Maxis CPU: $($_.LoadPercentage)%" }
  Get-CimInstance Win32_OperatingSystem | ForEach-Object {
    Write-Output ('Maxis free RAM: {0:N1} GiB' -f ($_.FreePhysicalMemory / 1MB))
  }
  if ($Mode -eq 'checks') {
    $env:DATABASE_URL = 'postgresql://finance:finance@127.0.0.1:6812/finance_no_database'
    pnpm exec turbo run test:finance-session --filter=@nessie/admin --concurrency=2
    if ($LASTEXITCODE -ne 0) { throw 'Finance unit gate failed.' }
    pnpm exec tsc --noEmit --strict --skipLibCheck --module ESNext --moduleResolution Bundler --target ES2023 `
      --jsx react-jsx --esModuleInterop --resolveJsonModule admin/test/finance-session-account-presentation.test.ts
  } else {
    if (Get-NetTCPConnection -LocalPort 6813 -State Listen -ErrorAction SilentlyContinue) {
      throw 'Port 6813 is occupied; no existing process was stopped.'
    }
    $env:NAV_E2E_ADMIN_PORT = '6813'
    $env:NAV_E2E_API_PORT = '6812'
    $env:CHROMIUM_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
    $env:FINANCE_ACCOUNTS_MODE = $Mode
    node admin/e2e/finance-mock/page-finishing/accounts.mjs
  }
  if ($LASTEXITCODE -ne 0) { throw "Accounts $Mode exited $LASTEXITCODE" }
} finally {
  if ($acquired) { $gate.ReleaseMutex() }
  $gate.Dispose()
}
