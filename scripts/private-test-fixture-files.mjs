// Private fixture files use the native filesystem's actual owner/access rules.
import { execFile } from 'node:child_process'
import { chmod, lstat, open, readFile, realpath } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { promisify } from 'node:util'

const execute = promisify(execFile)
const refused = () => { throw new Error('Protected test fixture configuration refused.') }
const systemKeys = new Set(['systemroot', 'windir', 'comspec', 'path', 'pathext', 'temp', 'tmp',
  'userprofile', 'username', 'appdata', 'localappdata'])

/** Native ACL children receive no fixture, signing, database or provider material. */
export function nativeFixtureEnvironment(base, path) {
  return { ...Object.fromEntries(Object.entries(base).filter(([key]) => systemKeys.has(key.toLowerCase()))),
    NESSIE_PRIVATE_FIXTURE_PATH: path }
}

const identity = `$ErrorActionPreference='Stop';
  $path=$env:NESSIE_PRIVATE_FIXTURE_PATH;
  $sid=[System.Security.Principal.WindowsIdentity]::GetCurrent().User;`
const verifyAcl = `
  $rules=@($acl.GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier]));
  $allows=@($rules | Where-Object { $_.AccessControlType -eq [System.Security.AccessControl.AccessControlType]::Allow });
  $others=@($allows | Where-Object { $_.IdentityReference.Value -ne $sid.Value });
  $needed=[System.Security.AccessControl.FileSystemRights]::Read;
  $read=@($allows | Where-Object { ($_.FileSystemRights -band $needed) -eq $needed });
  $ownerMatches=($acl.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -eq $sid.Value);
  if(-not ($ownerMatches -and $others.Count -eq 0 -and $read.Count -gt 0)) { throw 'Private fixture ACL refused' };
`
const inspectFile = `${identity}
  $acl=[System.IO.File]::GetAccessControl($path); ${verifyAcl}
  @{private=$true} | ConvertTo-Json -Compress`
const inspectDirectory = `${identity}
  $acl=[System.IO.Directory]::GetAccessControl($path); ${verifyAcl}
  if(-not $acl.AreAccessRulesProtected) { throw 'Private fixture inheritance refused' };
  @{private=$true} | ConvertTo-Json -Compress`
const protectFile = `${identity}
  $acl=[System.Security.AccessControl.FileSecurity]::new();
  $acl.SetOwner($sid); $acl.SetAccessRuleProtection($true,$false);
  $rule=[System.Security.AccessControl.FileSystemAccessRule]::new($sid,
    [System.Security.AccessControl.FileSystemRights]::FullControl,
    [System.Security.AccessControl.AccessControlType]::Allow);
  $acl.AddAccessRule($rule); [System.IO.File]::SetAccessControl($path,$acl);
  $acl=[System.IO.File]::GetAccessControl($path); ${verifyAcl}
  @{private=$true} | ConvertTo-Json -Compress`
const protectDirectory = `${identity}
  $acl=[System.Security.AccessControl.DirectorySecurity]::new();
  $acl.SetOwner($sid); $acl.SetAccessRuleProtection($true,$false);
  $flags=[System.Security.AccessControl.InheritanceFlags]::ContainerInherit -bor
    [System.Security.AccessControl.InheritanceFlags]::ObjectInherit;
  $rule=[System.Security.AccessControl.FileSystemAccessRule]::new($sid,
    [System.Security.AccessControl.FileSystemRights]::FullControl,$flags,
    [System.Security.AccessControl.PropagationFlags]::None,
    [System.Security.AccessControl.AccessControlType]::Allow);
  $acl.AddAccessRule($rule); [System.IO.Directory]::SetAccessControl($path,$acl);
  $acl=[System.IO.Directory]::GetAccessControl($path); ${verifyAcl}
  if(-not $acl.AreAccessRulesProtected) { throw 'Private fixture inheritance refused' };
  @{private=$true} | ConvertTo-Json -Compress`

async function nativeAcl(script, path) {
  try {
    const root = process.env.SystemRoot
    if (!root || !isAbsolute(root)) refused()
    const command = join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const { stdout } = await execute(command, ['-NoProfile', '-NonInteractive', '-EncodedCommand',
      Buffer.from(script, 'utf16le').toString('base64')], {
      env: nativeFixtureEnvironment(process.env, path), windowsHide: true, timeout: 15_000, maxBuffer: 16_384,
    })
    const result = JSON.parse(stdout.trim())
    if (result.private !== true || Object.keys(result).length !== 1) refused()
  } catch { refused() }
}

/** Called on a newly owned directory before any credential/key bytes are written. */
export async function preparePrivateFixtureDirectory(path) {
  const information = await lstat(path)
  if (!information.isDirectory() || information.isSymbolicLink()) refused()
  if (process.platform === 'win32') await nativeAcl(protectDirectory, await realpath(path))
  else await chmod(path, 0o700)
}

/** Normalize the empty file's native owner/ACL before its first credential bytes. */
export async function writePrivateFixtureFile(path, bytes) {
  if (!isAbsolute(path)) refused()
  const parent = dirname(path), information = await lstat(parent)
  if (!information.isDirectory() || information.isSymbolicLink()) refused()
  if (process.platform === 'win32') await nativeAcl(inspectDirectory, await realpath(parent))
  else if ((information.mode & 0o077) !== 0 || information.uid !== process.getuid()) refused()
  const file = await open(path, 'wx', 0o600)
  try {
    if (process.platform === 'win32') await nativeAcl(protectFile, await realpath(path))
    await file.writeFile(bytes)
  } finally { await file.close() }
}

export async function privateFile(path, repository = resolve(import.meta.dirname, '..')) {
  if (typeof path !== 'string' || !isAbsolute(path)) refused()
  const information = await lstat(path)
  if (!information.isFile() || information.isSymbolicLink()) refused()
  const actual = await realpath(path), delta = relative(await realpath(repository), actual)
  if (delta === '' || (!delta.startsWith('..') && !isAbsolute(delta))) refused()
  if (process.platform === 'win32') await nativeAcl(inspectFile, actual)
  else if ((information.mode & 0o077) !== 0 || information.uid !== process.getuid()) refused()
  return readFile(path, 'utf8')
}
