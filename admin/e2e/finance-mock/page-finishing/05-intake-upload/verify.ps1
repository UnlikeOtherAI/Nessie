param([ValidateSet('before', 'after', 'before-compact', 'after-compact', 'type', 'final')][string]$Mode = 'after')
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
  if ($Mode -eq 'type') {
    node node_modules/typescript/bin/tsc --noEmit --strict --skipLibCheck --module ESNext --moduleResolution Bundler --target ES2023 `
      --jsx react-jsx --esModuleInterop --resolveJsonModule --noUnusedLocals --noUnusedParameters `
      --noUncheckedIndexedAccess --verbatimModuleSyntax admin/test/finance-session-intake-finishing.test.ts
  } else {
    if (Get-NetTCPConnection -LocalPort 6807 -State Listen -ErrorAction SilentlyContinue) {
      throw 'Port 6807 is already in use; no existing process was stopped.'
    }
    $env:NAV_E2E_ADMIN_PORT = '6807'
    $env:NAV_E2E_API_PORT = '6806'
    $env:CHROMIUM_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
    $env:FINANCE_EVIDENCE_DIR = 'D:/BuildArtifacts/nessie/finance-completeness-20261107/page-finishing/05-intake-upload'
    $cases = if ($Mode -eq 'final') { @('after', 'before-compact', 'after-compact') } else { @($Mode) }
    foreach ($case in $cases) {
      $env:FINANCE_FINISHING_BASE = if ($case.StartsWith('before')) { '1' } else { '0' }
      $env:FINANCE_FINISHING_COMPACT = if ($case.EndsWith('compact')) { '1' } else { '0' }
      node admin/e2e/finance-mock/page-finishing/05-intake-upload/run.mjs
      if ($LASTEXITCODE -ne 0) { throw "Finance finishing $case verification exited $LASTEXITCODE" }
    }
  }
  if ($LASTEXITCODE -ne 0) { throw "Finance finishing $Mode verification exited $LASTEXITCODE" }
} finally {
  if ($acquired) { $verificationLock.ReleaseMutex() }
  $verificationLock.Dispose()
}
