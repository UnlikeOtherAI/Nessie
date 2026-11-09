param([ValidateSet('before', 'after', 'types', 'unit', 'lint')][string]$Mode = 'after')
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
  Get-CimInstance Win32_Processor | Select-Object -First 1 | ForEach-Object {
    Write-Output ('CPU load: {0}%' -f $_.LoadPercentage)
  }
  $env:NODE_OPTIONS = '--max-old-space-size=5120'
  if ($Mode -eq 'types') {
    pnpm exec tsc --noEmit --strict --skipLibCheck --module ESNext --moduleResolution Bundler --target ES2023 `
      --jsx react-jsx --esModuleInterop --resolveJsonModule admin/test/finance-session-invoice-identity.test.ts `
      admin/src/components/features/finance/FinanceMockScreen.tsx admin/src/pages/FinancePage.tsx
  } elseif ($Mode -eq 'unit') {
    $env:DATABASE_URL = 'postgresql://unused:unused@127.0.0.1:1/finance_pure_tests'
    pnpm exec turbo run test:finance-session --filter=@nessie/admin --concurrency=2
  } elseif ($Mode -eq 'lint') {
    $changed = git diff --name-only dd698b89b23f20b625c31f68298fd201045b7304 -- admin
    $untracked = git ls-files --others --exclude-standard -- admin
    $scripts = @($changed; $untracked) | Where-Object { $_ -match '\.(ts|tsx|mjs)$' }
    pnpm exec eslint @scripts
  } else {
    if (Get-NetTCPConnection -LocalPort 6841,6840 -State Listen -ErrorAction SilentlyContinue) {
      throw 'Port 6841 or placeholder 6840 is in use; no existing process was stopped.'
    }
    $env:NESSIE_ADMIN_PORT = '6841'
    $env:NAV_E2E_ADMIN_PORT = '6841'
    $env:NESSIE_API_PORT = '6840'
    $env:NAV_E2E_API_PORT = '6840'
    $env:NESSIE_UI_CATALOG_E2E_FIXTURE = '1'
    $env:CHROMIUM_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
    $env:FINANCE_INVOICE_BASE = if ($Mode -eq 'before') { '1' } else { '0' }
    node admin/e2e/finance-mock/post-fix/invoice-identity.mjs
  }
  if ($LASTEXITCODE -ne 0) { throw "Finance invoice $Mode verification exited $LASTEXITCODE" }
} finally {
  if ($acquired) { $verificationLock.ReleaseMutex() }
  $verificationLock.Dispose()
}
