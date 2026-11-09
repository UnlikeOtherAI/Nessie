param([ValidateSet('before', 'after', 'type', 'unit')][string]$Mode = 'after')
$ErrorActionPreference = 'Stop'
$lock = [Threading.Mutex]::new($false, 'Local\NessieFinanceVerification')
$acquired = $false
try {
  while (-not $acquired) {
    try { $acquired = $lock.WaitOne(50000) }
    catch [Threading.AbandonedMutexException] { $acquired = $true }
    if (-not $acquired) { Write-Output 'Group 18 waiting for Finance verification mutex (50 seconds).' }
  }
  Get-CimInstance Win32_OperatingSystem | Format-List FreePhysicalMemory
  Get-CimInstance Win32_Processor | Format-List LoadPercentage
  $env:NODE_OPTIONS = '--max-old-space-size=5120'
  if ($Mode -eq 'type') {
    New-Item -ItemType Directory -Path '.artifacts/page-finishing-18' -Force | Out-Null
    $root = (Get-Location).Path.Replace('\', '/')
    $config = @{
      extends = "$root/admin/tsconfig.json"
      compilerOptions = @{
        baseUrl = $root
        types = @('vite/client', 'node')
        paths = @{
          '@nessie/client-core' = @('packages/client-core/src/index.ts')
          '@nessie/schemas' = @('packages/schemas/src/index.ts')
          '@nessie/screen-bar' = @('packages/screen-bar/src/index.ts')
          '@nessie/executor-protocol' = @('executor/packages/protocol/src/index.ts')
          '@nessie/executor-protocol/*' = @('executor/packages/protocol/src/*')
          '@unlikeotherai/billing-statement-protocol' = @('packages/billing-statement-protocol/src/index.ts')
        }
      }
      include = @("$root/admin/src/components/features/finance/FinanceTable.tsx",
        "$root/admin/test/finance-session-page-finishing-18.test.ts")
    }
    $config | ConvertTo-Json -Depth 10 | Set-Content '.artifacts/page-finishing-18/tsconfig.json'
    pnpm exec tsc --project .artifacts/page-finishing-18/tsconfig.json
  } elseif ($Mode -eq 'unit') {
    $env:DATABASE_URL = 'postgresql://finance_unit:unused@127.0.0.1:1/finance_unit_no_database'
    pnpm exec turbo run test:finance-session --filter=@nessie/admin --concurrency=2
  } else {
    if (Get-NetTCPConnection -LocalPort 6826,6827 -State Listen -ErrorAction SilentlyContinue) {
      throw 'Group 18 fixture ports are occupied; no existing process was stopped.'
    }
    $env:NAV_E2E_ADMIN_PORT = '6827'
    $env:NAV_E2E_API_PORT = '6826'
    $env:CHROMIUM_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
    $env:FINANCE_18_BASE = if ($Mode -eq 'before') { '1' } else { '0' }
    $env:FINANCE_EVIDENCE_DIR = 'D:/BuildArtifacts/nessie/finance-completeness-20261107/page-finishing/18-schedules-templates'
    node admin/e2e/finance-mock/page-finishing/18-schedules-templates.mjs
  }
  if ($LASTEXITCODE -ne 0) { throw "Group 18 $Mode exited $LASTEXITCODE" }
} finally {
  if ($acquired) { $lock.ReleaseMutex() }
  $lock.Dispose()
}
