[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$BuildDirectory,
    [string]$CefRoot = $env:NESSIE_KELPIE_CEF_ROOT,
    [string]$CefWrapper = $env:NESSIE_KELPIE_CEF_WRAPPER
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$sdk = Join-Path $root 'vendor/kelpie'
$out = [IO.Path]::GetFullPath($BuildDirectory)
New-Item -ItemType Directory -Force -Path $out | Out-Null
$pin = ((& git -C $root ls-files --stage vendor/kelpie) -split '\s+')[1]
$revision = (& git -C $sdk rev-parse HEAD).Trim()
if ($LASTEXITCODE -ne 0 -or $pin -ne $revision -or (& git -C $sdk status --porcelain --untracked-files=no)) {
    throw 'Kelpie source must match the pinned revision'
}
$vswhere = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Microsoft Visual Studio/Installer/vswhere.exe'
$installation = (& $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath).Trim()
if (!$installation) { throw 'Visual Studio x64 C++ tools are required' }
$developer = Join-Path $installation 'Common7/Tools/VsDevCmd.bat'
# Capture only the toolchain process environment; never print it in build diagnostics.
$toolchain = & cmd.exe /d /s /c ('call "{0}" -arch=x64 -host_arch=x64 >nul && set' -f $developer)
foreach ($line in $toolchain) {
    if ($line -match '^([^=]+)=(.*)$') { Set-Item -Path ('Env:' + $matches[1]) -Value $matches[2] }
}
function Run([scriptblock]$Action) {
    & $Action
    if ($LASTEXITCODE -ne 0) { throw "Native browser build failed ($LASTEXITCODE)" }
}
if (!$CefRoot) {
    $download = & (Join-Path $sdk 'scripts/download-cef-windows.ps1') -CacheRoot (Join-Path $out 'cef-cache')
    if ($LASTEXITCODE -ne 0 -or $download -notmatch '^CEF_ROOT=(.+)$') { throw 'Pinned CEF SDK unavailable' }
    $CefRoot = $matches[1]
}
$proof = Get-Content -Raw -LiteralPath (Join-Path $CefRoot '.kelpie-cef-proof.json') | ConvertFrom-Json
if ($proof.archiveSha256 -ne 'DB3E0751979C3CB3068F732ED4F0EF12ADE69D183D98CEEE120AD08C8D00F74C' -or
    $proof.bootstrapSha256 -ne (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $CefRoot 'Release/bootstrap.exe')).Hash) {
    throw 'CEF source does not match its pinned archive proof'
}
if (!$CefWrapper) {
    $wrapperDirectory = Join-Path $out 'wrapper'
    Run { cmake -S $CefRoot -B $wrapperDirectory -G Ninja -DCMAKE_BUILD_TYPE=Release -DUSE_SANDBOX=ON -DCEF_RUNTIME_LIBRARY_FLAG=/MT }
    Run { cmake --build $wrapperDirectory --target libcef_dll_wrapper --parallel 2 }
    $CefWrapper = Join-Path $wrapperDirectory 'libcef_dll_wrapper/libcef_dll_wrapper.lib'
}
$wrapperCache = Join-Path (Split-Path -Parent (Split-Path -Parent $CefWrapper)) 'CMakeCache.txt'
if (!(Select-String -LiteralPath $wrapperCache -Pattern '^USE_SANDBOX:BOOL=ON
Run { cmake -S (Join-Path $root 'native/kelpie/windows') -B $build -G Ninja -DCMAKE_BUILD_TYPE=Release "-DCEF_ROOT=$CefRoot" "-DCEF_WRAPPER=$CefWrapper" }
Run { cmake --build $build --target nessie_kelpie --parallel 2 }
$stage = [IO.Path]::GetFullPath((Join-Path $root 'desktop/src-tauri/resources/kelpie-windows'))
# Check every child component before recursively replacing this fixed generated directory.
$checked = Join-Path $root 'desktop'
foreach ($part in @('src-tauri', 'resources', 'kelpie-windows')) {
    $checked = Join-Path $checked $part
    if ((Test-Path -LiteralPath $checked) -and ((Get-Item -LiteralPath $checked).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Browser staging must stay inside this worktree'
    }
}
if (Test-Path -LiteralPath $stage) {
    $resolved = (Resolve-Path -LiteralPath $stage).Path
    if ($resolved -ne $stage -or (Get-Content -Raw -LiteralPath (Join-Path $stage 'generated.txt')) -ne ("Nessie Kelpie build output" + [char]10)) {
        throw 'Refusing to replace an unowned browser runtime'
    }
    Remove-Item -Recurse -Force -LiteralPath $resolved
}
New-Item -ItemType Directory -Force -Path $stage | Out-Null
[IO.File]::WriteAllText((Join-Path $stage 'generated.txt'), ("Nessie Kelpie build output" + [char]10))
Get-ChildItem -LiteralPath $build -File | Where-Object { $_.Extension -in @('.exe', '.dll', '.pak', '.dat', '.bin', '.json') } |
    Copy-Item -Destination $stage
Copy-Item -Recurse -LiteralPath (Join-Path $build 'locales') -Destination (Join-Path $stage 'locales')
Copy-Item -LiteralPath (Join-Path $sdk 'LICENSE') -Destination (Join-Path $stage 'KELPIE-LICENSE.txt')
Copy-Item -LiteralPath (Join-Path $CefRoot 'LICENSE.txt') -Destination (Join-Path $stage 'CEF-LICENSE.txt')
Copy-Item -Recurse -LiteralPath (Join-Path $sdk 'core/native/licenses') -Destination (Join-Path $stage 'licenses')
[IO.File]::WriteAllText((Join-Path $stage 'revision.txt'), $revision)
foreach ($name in @('nessie_kelpie.exe', 'nessie_kelpie.dll', 'chrome_elf.dll')) {
    if (!(Test-Path -LiteralPath (Join-Path $stage $name))) { throw 'Incomplete browser runtime' }
}
 -Quiet) -or
    !(Select-String -LiteralPath $wrapperCache -Pattern '^CEF_RUNTIME_LIBRARY_FLAG:STRING=/MT
Run { cmake -S (Join-Path $root 'native/kelpie/windows') -B $build -G Ninja -DCMAKE_BUILD_TYPE=Release "-DCEF_ROOT=$CefRoot" "-DCEF_WRAPPER=$CefWrapper" }
Run { cmake --build $build --target nessie_kelpie --parallel 2 }
$stage = Join-Path $root 'desktop/src-tauri/resources/kelpie-windows'
# Check every child component before recursively replacing this fixed generated directory.
$checked = Join-Path $root 'desktop'
foreach ($part in @('src-tauri', 'resources', 'kelpie-windows')) {
    $checked = Join-Path $checked $part
    if ((Test-Path -LiteralPath $checked) -and ((Get-Item -LiteralPath $checked).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Browser staging must stay inside this worktree'
    }
}
if (Test-Path -LiteralPath $stage) {
    $resolved = (Resolve-Path -LiteralPath $stage).Path
    if ($resolved -ne $stage -or (Get-Content -Raw -LiteralPath (Join-Path $stage 'generated.txt')) -ne ("Nessie Kelpie build output" + [char]10)) {
        throw 'Refusing to replace an unowned browser runtime'
    }
    Remove-Item -Recurse -Force -LiteralPath $resolved
}
New-Item -ItemType Directory -Force -Path $stage | Out-Null
[IO.File]::WriteAllText((Join-Path $stage 'generated.txt'), ("Nessie Kelpie build output" + [char]10))
Get-ChildItem -LiteralPath $build -File | Where-Object { $_.Extension -in @('.exe', '.dll', '.pak', '.dat', '.bin', '.json') } |
    Copy-Item -Destination $stage
Copy-Item -Recurse -LiteralPath (Join-Path $build 'locales') -Destination (Join-Path $stage 'locales')
[IO.File]::WriteAllText((Join-Path $stage 'revision.txt'), $revision)
foreach ($name in @('nessie_kelpie.exe', 'nessie_kelpie.dll', 'chrome_elf.dll')) {
    if (!(Test-Path -LiteralPath (Join-Path $stage $name))) { throw 'Incomplete browser runtime' }
}
 -Quiet)) {
    throw 'CEF wrapper must retain its sandbox and static runtime'
}
$build = Join-Path $out 'build'
Run { cmake -S (Join-Path $root 'native/kelpie/windows') -B $build -G Ninja -DCMAKE_BUILD_TYPE=Release "-DCEF_ROOT=$CefRoot" "-DCEF_WRAPPER=$CefWrapper" }
Run { cmake --build $build --target nessie_kelpie --parallel 2 }
$stage = Join-Path $root 'desktop/src-tauri/resources/kelpie-windows'
# Check every child component before recursively replacing this fixed generated directory.
$checked = Join-Path $root 'desktop'
foreach ($part in @('src-tauri', 'resources', 'kelpie-windows')) {
    $checked = Join-Path $checked $part
    if ((Test-Path -LiteralPath $checked) -and ((Get-Item -LiteralPath $checked).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Browser staging must stay inside this worktree'
    }
}
if (Test-Path -LiteralPath $stage) {
    $resolved = (Resolve-Path -LiteralPath $stage).Path
    if ($resolved -ne $stage -or (Get-Content -Raw -LiteralPath (Join-Path $stage 'generated.txt')) -ne ("Nessie Kelpie build output" + [char]10)) {
        throw 'Refusing to replace an unowned browser runtime'
    }
    Remove-Item -Recurse -Force -LiteralPath $resolved
}
New-Item -ItemType Directory -Force -Path $stage | Out-Null
[IO.File]::WriteAllText((Join-Path $stage 'generated.txt'), ("Nessie Kelpie build output" + [char]10))
Get-ChildItem -LiteralPath $build -File | Where-Object { $_.Extension -in @('.exe', '.dll', '.pak', '.dat', '.bin', '.json') } |
    Copy-Item -Destination $stage
Copy-Item -Recurse -LiteralPath (Join-Path $build 'locales') -Destination (Join-Path $stage 'locales')
[IO.File]::WriteAllText((Join-Path $stage 'revision.txt'), $revision)
foreach ($name in @('nessie_kelpie.exe', 'nessie_kelpie.dll', 'chrome_elf.dll')) {
    if (!(Test-Path -LiteralPath (Join-Path $stage $name))) { throw 'Incomplete browser runtime' }
}

Copy-Item -LiteralPath (Join-Path $sdk 'LICENSE') -Destination (Join-Path $stage 'KELPIE-LICENSE.txt')
Copy-Item -LiteralPath (Join-Path $CefRoot 'LICENSE.txt') -Destination (Join-Path $stage 'CEF-LICENSE.txt')
Copy-Item -Recurse -LiteralPath (Join-Path $sdk 'core/native/licenses') -Destination (Join-Path $stage 'licenses')

Run { node (Join-Path $root 'desktop/scripts/sign-kelpie-windows.mjs') $stage }
