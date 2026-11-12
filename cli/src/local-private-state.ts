import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmodSync, closeSync, existsSync, fsyncSync, linkSync, lstatSync,
  mkdirSync, openSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, parse, resolve } from 'node:path'

/** Reject symlink/junction traversal before creating or reading protected state. */
export const assertPlainPath = (path: string): void => {
  const absolute = resolve(path)
  let current = parse(absolute).root
  for (const part of absolute.slice(current.length).split(/[\\/]/)) {
    current = join(current, part)
    if (existsSync(current) && lstatSync(current).isSymbolicLink()) {
      throw new Error('Local state cannot traverse a symbolic link or junction.')
    }
  }
}

export const ensurePrivateDirectory = (path: string): void => {
  assertPlainPath(path)
  mkdirSync(path, { recursive: true, mode: 0o700 })
  if (process.platform !== 'win32') {
    chmodSync(path, 0o700)
    return
  }
  // Set an explicit protected DACL, not a chmod that Windows ignores. Never
  // interpolate paths into PowerShell code; pass the path via the environment.
  const script = '$p=$env:NESSIE_PRIVATE_DIRECTORY; '
    + '$sid=[System.Security.Principal.WindowsIdentity]::GetCurrent().User; '
    + '$acl=[System.Security.AccessControl.DirectorySecurity]::new(); '
    + '$acl.SetOwner($sid); $acl.SetAccessRuleProtection($true,$false); '
    + '$rule=[System.Security.AccessControl.FileSystemAccessRule]::new('
    + '$sid,"FullControl","ContainerInherit,ObjectInherit","None","Allow"); '
    // Windows PowerShell can inherit an incompatible PSModulePath from pwsh.
    // Its framework API needs no ambient module discovery to publish this DACL.
    + '$acl.AddAccessRule($rule); [System.IO.Directory]::SetAccessControl($p,$acl)'
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    env: { ...process.env, NESSIE_PRIVATE_DIRECTORY: path }, stdio: 'pipe', windowsHide: true,
  })
  if (result.status !== 0) throw new Error('Could not protect the local state directory.')
}

export const writePrivateFile = (path: string, contents: string, exclusive = false): void => {
  ensurePrivateDirectory(dirname(path))
  assertPlainPath(path)
  const temporary = `${path}.${randomBytes(16).toString('hex')}.tmp`
  const fd = openSync(temporary, 'wx', 0o600)
  try {
    writeFileSync(fd, contents)
    fsyncSync(fd)
  } finally { closeSync(fd) }
  try {
    // A hard link publishes fully flushed bytes with atomic no-clobber semantics.
    if (exclusive) linkSync(temporary, path)
    else renameSync(temporary, path)
    if (process.platform !== 'win32') {
      const directory = openSync(dirname(path), 'r')
      try { fsyncSync(directory) } finally { closeSync(directory) }
    }
  } finally { if (existsSync(temporary)) unlinkSync(temporary) }
}
