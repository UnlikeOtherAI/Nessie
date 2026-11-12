import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { writePrivateFile } from './local-private-state.js'

test('private state publishes and replaces complete files without leftover staging bytes', t => {
  const root = mkdtempSync(join(tmpdir(), 'nessie private & state '))
  const previousModules = process.env.PSModulePath
  // Reproduce a launcher started under another PowerShell version or profile.
  if (process.platform === 'win32') process.env.PSModulePath = join(root, 'no-modules')
  t.after(() => {
    if (previousModules === undefined) delete process.env.PSModulePath
    else process.env.PSModulePath = previousModules
    rmSync(root, { recursive: true, force: true })
  })
  const directory = join(root, 'protected')
  const path = join(directory, 'config.json')
  writePrivateFile(path, '{"version":1}')
  assert.equal(readFileSync(path, 'utf8'), '{"version":1}')
  writePrivateFile(path, '{"version":2}')
  assert.equal(readFileSync(path, 'utf8'), '{"version":2}')
  assert.throws(() => writePrivateFile(path, 'must not replace', true), { code: 'EEXIST' })
  assert.equal(readFileSync(path, 'utf8'), '{"version":2}')
  assert.deepEqual(readdirSync(directory), ['config.json'])
  if (process.platform !== 'win32') {
    assert.equal(statSync(path).mode & 0o777, 0o600)
    assert.equal(statSync(directory).mode & 0o777, 0o700)
    return
  }
  const inspect = '$acl=[System.IO.Directory]::GetAccessControl($env:NESSIE_PRIVATE_DIRECTORY); '
    + '$sid=[System.Security.Principal.WindowsIdentity]::GetCurrent().User; '
    + '$rules=$acl.GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier]); '
    + 'if (!$acl.AreAccessRulesProtected -or $rules.Count -ne 1 '
    + '-or $rules[0].IdentityReference -ne $sid -or $rules[0].IsInherited '
    + '-or $rules[0].AccessControlType -ne "Allow" '
    + '-or $rules[0].FileSystemRights -ne "FullControl") { exit 1 }'
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand',
    Buffer.from(inspect, 'utf16le').toString('base64')], {
    env: { ...process.env, NESSIE_PRIVATE_DIRECTORY: directory }, stdio: 'pipe', windowsHide: true,
  })
  assert.equal(result.status, 0, 'the actual DACL grants only the current Windows SID')
})
