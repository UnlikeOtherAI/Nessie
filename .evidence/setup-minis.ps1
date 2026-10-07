$ErrorActionPreference = 'Stop'
Set-Location C:/Users/ondre/Projects/Nessie/.worktrees/fullsend-document-recovery
$sourceRoot = 'C:/Users/ondre/Projects/Nessie/.worktrees/fullsend-integration-review/node_modules/@deep'
$targetRoot = (Resolve-Path node_modules/@deep).Path
foreach ($name in @('agent', 'identity', 'memory')) {
  $targetPkg = Join-Path $targetRoot $name
  $sourcePkg = Join-Path $sourceRoot $name
  $files = @(Get-Item (Join-Path $targetPkg 'package.json')) + @(Get-ChildItem (Join-Path $targetPkg 'src') -Recurse -File)
  foreach ($file in $files) {
    $relative = $file.FullName.Substring($targetPkg.Length + 1)
    if ((Get-FileHash $file.FullName).Hash -ne (Get-FileHash (Join-Path $sourcePkg $relative)).Hash) {
      throw "Private artifact source mismatch: $name/$relative"
    }
  }
  Copy-Item (Join-Path $sourcePkg 'dist') $targetPkg -Recurse -Force
}
Push-Location api
pnpm exec prisma generate *> ../.evidence/prisma-generate.log
if ($LASTEXITCODE -ne 0) { throw 'Prisma generation failed' }
Pop-Location
Write-Output 'Verified private artifacts and generated Prisma'
