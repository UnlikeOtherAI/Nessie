// Native filesystem proof only. These JSON rows confer no product admission.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { lstat, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import test from 'node:test'
import { loadFixture, privateFile, SERVING_LOGINS } from './protected-test-environment.mjs'
import { nativeFixtureEnvironment, preparePrivateFixtureDirectory, writePrivateFixtureFile } from './private-test-fixture-files.mjs'

const execute = promisify(execFile)
const native = async (path, statement) => {
  const script = `$ErrorActionPreference='Stop'; $path=$env:NESSIE_PRIVATE_FIXTURE_PATH;
    $sid=[System.Security.Principal.WindowsIdentity]::GetCurrent().User;
    ${statement}; @{done=$true} | ConvertTo-Json -Compress`
  const { stdout } = await execute(join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
      env: nativeFixtureEnvironment(process.env, path), windowsHide: true, timeout: 15_000, maxBuffer: 16_384,
    })
  assert.deepEqual(JSON.parse(stdout.trim()), { done: true })
}
const allowUsers = `$acl=[System.IO.File]::GetAccessControl($path);
  $users=[System.Security.Principal.SecurityIdentifier]::new('S-1-5-32-545');
  $rule=[System.Security.AccessControl.FileSystemAccessRule]::new($users,
    [System.Security.AccessControl.FileSystemRights]::Read,
    [System.Security.AccessControl.AccessControlType]::Allow);
  $acl.AddAccessRule($rule); [System.IO.File]::SetAccessControl($path,$acl)`
const restoreOwner = `$acl=[System.Security.AccessControl.FileSecurity]::new();
  $acl.SetOwner($sid); $acl.SetAccessRuleProtection($true,$false);
  $rule=[System.Security.AccessControl.FileSystemAccessRule]::new($sid,
    [System.Security.AccessControl.FileSystemRights]::FullControl,
    [System.Security.AccessControl.AccessControlType]::Allow);
  $acl.AddAccessRule($rule); [System.IO.File]::SetAccessControl($path,$acl)`

test('Windows native owner and ACL checks protect original fixture files without a mode exception', async (t) => {
  assert.equal(process.platform, 'win32', 'This proof requires real Windows; it cannot skip native ACL validation.')
  const directory = await mkdtemp(join(tmpdir(), 'nessie-native-fixture-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await preparePrivateFixtureDirectory(directory)
  const signer = join(directory, 'signer'), file = join(directory, 'fixture.json')
  const fixture = {
    NESSIE_TEST_DATABASE_ROLE_PREFIX: 'ntci_native', NESSIE_SCOPE_AUDIENCE: 'nessie.test.ci.native',
    NESSIE_SCOPE_SIGNING_KEY_ID: 'ci-native', NESSIE_SCOPE_SIGNING_KEY_FILE: signer,
  }
  for (const [variable, role] of [...SERVING_LOGINS, ['MIGRATION_DATABASE_URL', 'migrator']]) {
    fixture[variable] = `postgresql://ntci_native_${role}:${'f'.repeat(32)}@localhost:5432/nessie_team_isolation_db_ci_native`
  }
  await writePrivateFixtureFile(signer, 'f'.repeat(64) + '\n')
  await writePrivateFixtureFile(file, JSON.stringify({ version: 1, revision: 'a'.repeat(40), environment: fixture, private: true }))
  await t.test('empty-file owner and ACL are established before original private bytes are written', async () => {
    assert.equal(await privateFile(signer), 'f'.repeat(64) + '\n')
    assert.deepEqual(await loadFixture(file), fixture)
  })
  await t.test('private creation refuses replacing original bytes', async () => {
    await assert.rejects(writePrivateFixtureFile(file, 'replacement'), { code: 'EEXIST' })
    assert.deepEqual(await loadFixture(file), fixture)
  })
  await t.test('a widened actual parent ACL refuses before creating any file', async () => {
    const rejected = join(directory, 'refused')
    await native(directory, allowUsers.replaceAll('[System.IO.File]', '[System.IO.Directory]'))
    try { await assert.rejects(writePrivateFixtureFile(rejected, 'private-bytes'), /configuration refused/) }
    finally { await preparePrivateFixtureDirectory(directory) }
    await assert.rejects(lstat(rejected), { code: 'ENOENT' })
    assert.equal(await readFile(signer, 'utf8'), 'f'.repeat(64) + '\n')
  })
  await t.test('a real Users read ACE refuses despite the caller private flag', async () => {
    await native(file, allowUsers)
    try { await assert.rejects(loadFixture(file), { message: 'Protected test fixture configuration refused.' }) }
    finally { await native(file, restoreOwner) }
    assert.deepEqual(await loadFixture(file), fixture)
  })
  await t.test('a widened signer ACL refuses an otherwise private complete fixture', async () => {
    await native(signer, allowUsers)
    try { await assert.rejects(loadFixture(file), /configuration refused/) }
    finally { await native(signer, restoreOwner) }
    assert.deepEqual(await loadFixture(file), fixture)
  })
  await t.test('read-only current-user permission remains private and readable', async () => {
    await native(signer, restoreOwner.replace('::FullControl', '::Read'))
    try { assert.equal(await privateFile(signer), 'f'.repeat(64) + '\n') }
    finally { await native(signer, restoreOwner) }
  })
  await t.test('a missing native command refuses without a fallback or provider details', async () => {
    const originalSystemRoot = process.env.SystemRoot
    const rejected = join(directory, 'unavailable-native-write')
    try {
      process.env.SystemRoot = join(directory, 'unavailable-native-command')
      await assert.rejects(loadFixture(file), { message: 'Protected test fixture configuration refused.' })
      await assert.rejects(writePrivateFixtureFile(rejected, 'private-bytes'), /configuration refused/)
    } finally { process.env.SystemRoot = originalSystemRoot }
    await assert.rejects(lstat(rejected), { code: 'ENOENT' })
    assert.deepEqual(await loadFixture(file), fixture)
  })
  await t.test('checkout-contained files remain refused even with genuine private ACLs', async () => {
    await assert.rejects(loadFixture(file, directory), /configuration refused/)
  })
})
