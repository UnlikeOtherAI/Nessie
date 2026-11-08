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
  Get-CimInstance Win32_OperatingSystem | ForEach-Object {
    Write-Output ('Maxis free RAM: {0:N1} GiB' -f ($_.FreePhysicalMemory / 1MB))
  }
  Get-CimInstance Win32_Processor | ForEach-Object { Write-Output ('CPU load: {0}%' -f $_.LoadPercentage) }
  if ($Mode -eq 'type') {
    pnpm exec tsc --noEmit --strict --noUnusedLocals --noUnusedParameters --noUncheckedIndexedAccess `
      --skipLibCheck --module ESNext --moduleResolution Bundler --target ES2023 `
      --jsx react-jsx --esModuleInterop --resolveJsonModule admin/test/finance-session-agents-finishing.test.ts `
      admin/src/components/features/finance/FinanceRecordRows.tsx
  } else {
    if (Get-NetTCPConnection -LocalPort 6831,6830 -State Listen -ErrorAction SilentlyContinue) {
      throw 'Assigned port 6830 or 6831 is in use; no existing process was stopped.'
    }
    $env:NAV_E2E_ADMIN_PORT = '6831'
    $env:NAV_E2E_API_PORT = '6830'
    $env:CHROMIUM_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
    $env:FINANCE_FINISHING_MODE = $Mode
    $env:FINANCE_EVIDENCE_DIR = "D:/BuildArtifacts/nessie/finance-completeness-20261107/page-finishing/20-agents-scenarios/$Mode"
    node admin/e2e/finance-mock/page-finishing/20/run.mjs
  }
  if ($LASTEXITCODE -ne 0) { throw "Finance group 20 $Mode verification exited $LASTEXITCODE" }
} finally {
  if ($acquired) { $verificationMutex.ReleaseMutex() }
  $verificationMutex.Dispose()
}
