param([ValidateSet('before', 'after')][string]$Mode = 'after', [switch]$Documents)
$ErrorActionPreference = 'Stop'
$mutex = [Threading.Mutex]::new($false, 'Local\NessieFinanceVerification')
$acquired = $false
try {
  while (-not $acquired) {
    try { $acquired = $mutex.WaitOne(50000) }
    catch [Threading.AbandonedMutexException] { $acquired = $true }
    if (-not $acquired) { Write-Output 'Waiting for Finance verification mutex.' }
  }
  Get-CimInstance Win32_OperatingSystem | Format-List FreePhysicalMemory
  Get-CimInstance Win32_Processor | Format-List LoadPercentage
  if (Get-NetTCPConnection -LocalPort 6860,6861 -State Listen -ErrorAction SilentlyContinue) { throw 'Finance port occupied.' }
  $env:NESSIE_ADMIN_PORT = '6861'; $env:NESSIE_API_PORT = '6860'
  $env:NESSIE_UI_CATALOG_E2E_FIXTURE = '1'
  $env:CHROMIUM_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
  $env:FINANCE_RESIDUAL_BASE = if ($Mode -eq 'before') { '1' } else { '0' }
  $env:FINANCE_RESIDUAL_DOCUMENTS = if ($Documents) { '1' } else { '0' }
  $area = if ($Documents) { 'integration-final-documents' } else { 'integration-final-residuals' }
  $env:FINANCE_EVIDENCE_DIR = "D:/BuildArtifacts/nessie/finance-completeness-20261107/$area/$Mode"
  node --import tsx admin/e2e/finance-mock/post-fix/final-residuals.mjs
  if ($LASTEXITCODE -ne 0) { throw "Final Finance residuals $Mode exited $LASTEXITCODE" }
} finally {
  if ($acquired) { $mutex.ReleaseMutex() }
  $mutex.Dispose()
}
