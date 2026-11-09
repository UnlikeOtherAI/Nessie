param([ValidateSet('before', 'after', 'types')][string]$Mode = 'after')
$ErrorActionPreference = 'Stop'
$mutex = [Threading.Mutex]::new($false, 'Local\NessieFinanceVerification')
$acquired = $false
try {
  while (-not $acquired) {
    try { $acquired = $mutex.WaitOne(50000) }
    catch [Threading.AbandonedMutexException] { $acquired = $true }
    if (-not $acquired) { Write-Output 'Invoice verification waiting for Local\NessieFinanceVerification (50s).' }
  }
  Write-Output "Invoice verification acquired mutex: $Mode"
  Get-CimInstance Win32_Processor | Select-Object LoadPercentage
  Get-CimInstance Win32_OperatingSystem | Select-Object FreePhysicalMemory
  $env:NAV_E2E_ADMIN_PORT = '6819'
  $env:NAV_E2E_API_PORT = '6818'
  $env:CHROMIUM_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
  $env:FINANCE_EVIDENCE_DIR = 'D:/BuildArtifacts/nessie/finance-completeness-20261107/page-finishing/13-14-invoice-editors'
  if ($Mode -eq 'types') {
    & node --max-old-space-size=5120 node_modules/typescript/bin/tsc --noEmit --project admin/e2e/finance-mock/page-finishing/invoice-types.json
  } else {
    $listeners = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -in 6818,6819 }
    if ($listeners) { throw 'Assigned invoice verification ports are occupied.' }
    $env:FINANCE_INVOICE_BASE = if ($Mode -eq 'before') { '1' } else { '0' }
    & node --import tsx admin/e2e/finance-mock/page-finishing/invoice-editors.mjs
  }
  if ($LASTEXITCODE -ne 0) { throw "Invoice $Mode failed with exit $LASTEXITCODE" }
} finally {
  if ($acquired) { $mutex.ReleaseMutex(); Write-Output 'Invoice verification released mutex.' }
  $mutex.Dispose()
}
