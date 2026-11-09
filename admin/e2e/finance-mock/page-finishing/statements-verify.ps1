param([ValidateSet('before', 'after', 'types', 'unit', 'gates')][string]$Mode = 'after')
$ErrorActionPreference = 'Stop'
if ($env:COMPUTERNAME -ne 'MAXIS') { throw 'Finance verification must run on Maxis.' }
$verificationMutex = [Threading.Mutex]::new($false, 'Local\NessieFinanceVerification')
$acquired = $false
try {
  while (-not $acquired) {
    try { $acquired = $verificationMutex.WaitOne(50000) }
    catch [Threading.AbandonedMutexException] { $acquired = $true }
    if (-not $acquired) { Write-Output 'Statements: waiting for Finance verification mutex (50 seconds).' }
  }
  Get-CimInstance Win32_OperatingSystem | ForEach-Object {
    Write-Output ('Maxis free RAM: {0:N1} GiB' -f ($_.FreePhysicalMemory / 1MB))
  }
  Get-CimInstance Win32_Processor | ForEach-Object { Write-Output ('CPU load: {0}%' -f $_.LoadPercentage) }
  $env:NODE_OPTIONS = '--max-old-space-size=5120'
  if ($Mode -eq 'types') {
    pnpm exec tsc --noEmit -p admin/e2e/finance-mock/page-finishing/statements-tsconfig.json
  } elseif ($Mode -eq 'unit') {
    $env:DATABASE_URL = 'postgresql://finance:finance@127.0.0.1:1/finance_no_database'
    pnpm exec turbo run test:finance-session --filter=@nessie/admin --concurrency=1
  } elseif ($Mode -eq 'gates') {
    pnpm lint:translations
    if ($LASTEXITCODE -ne 0) { throw 'Translation lint failed' }
    pnpm lint:navigation-surfaces
    if ($LASTEXITCODE -ne 0) { throw 'Navigation gates failed' }
    pnpm lint:finance-mock-source
  } else {
    if (Get-NetTCPConnection -LocalPort 6816,6817 -State Listen -ErrorAction SilentlyContinue) {
      throw 'Statements port is occupied; no existing process was stopped.'
    }
    $env:NESSIE_ADMIN_PORT = '6817'
    $env:NESSIE_API_PORT = '6816'
    $env:CHROMIUM_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
    $env:FINANCE_STATEMENTS_PHASE = $Mode
    $env:FINANCE_EVIDENCE_DIR = 'D:/BuildArtifacts/nessie/finance-completeness-20261107/page-finishing/11-12-statements'
    node admin/e2e/finance-mock/page-finishing/statements.mjs
  }
  if ($LASTEXITCODE -ne 0) { throw "Statements $Mode verification exited $LASTEXITCODE" }
} finally {
  if ($acquired) { $verificationMutex.ReleaseMutex() }
  $verificationMutex.Dispose()
}
