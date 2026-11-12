import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { loadConfig } from '@nessie/config'
import { localEncryption } from './local-config.js'
import { databaseIdentity, databaseUrl, postgresEnvironment, waitForPostgresReady } from './local-database.js'
import { registerDiagnosticSecret, safeException, sanitizeDiagnostic } from './diagnostics.js'
import { loadInstallKeys, writePrivateFile } from './local-private-state.js'
import { runChecked } from './local-process.js'

test('install roots are independent, stable, and published once across processes', async () => {
  const root = mkdtempSync(join(tmpdir(), 'nessie-cli-keys-'))
  try {
    const directory = join(root, 'shared')
    const script = `import { loadInstallKeys } from ${JSON.stringify(new URL('./local-private-state.ts', import.meta.url).href)};
      loadInstallKeys(process.env.TEST_KEY_DIRECTORY);`
    const results = await Promise.all(Array.from({ length: 4 }, () => new Promise<number | null>((resolve, reject) => {
      const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
        env: { ...process.env, TEST_KEY_DIRECTORY: directory }, stdio: 'pipe',
      })
      child.once('error', reject)
      child.once('exit', resolve)
    })))
    assert.deepEqual(results, [0, 0, 0, 0])
    const first = loadInstallKeys(directory)
    assert.deepEqual(loadInstallKeys(directory), first)
    assert.notEqual(first.signing, first.encryption)
    assert.notEqual(loadInstallKeys(join(root, 'other')).signing, first.signing)
    assert.notEqual(loadInstallKeys(join(root, 'other')).encryption, first.encryption)
    const signature = (key: string) => createHmac('sha256', key).update('old-access-claims').digest('hex')
    assert.notEqual(signature(first.signing), signature('nessie-local-dev-secret'))
    writeFileSync(join(directory, 'keys.json.interrupted.tmp'), 'partial')
    assert.deepEqual(loadInstallKeys(directory), first)
    assert.throws(() => writePrivateFile(join(directory, 'keys.json'), '{}', true), { code: 'EEXIST' })
    assert.deepEqual(JSON.parse(readFileSync(join(directory, 'keys.json'), 'utf8')), first)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('explicit rings are unchanged; compatibility roots only decrypt while new writes use the install root', () => {
  const base = loadConfig({ argv: [], env: {}, cwd: tmpdir() })
  const keys = { version: 1 as const, signing: 'a'.repeat(64), encryption: 'b'.repeat(64) }
  const ring = localEncryption(base, keys)
  assert.equal(ring.keys[ring.activeKeyVersion!], keys.encryption)
  assert.equal(ring.keys['local-ephemeral'], 'nessie-local-dev-secret')
  base.auth.secret = 'explicit-signing-root'
  assert.equal(localEncryption(base, keys).legacyKey, base.auth.secret)
  base.encryption = { activeKeyVersion: 'chosen', keys: { chosen: 'explicit-encryption-root' } }
  assert.equal(localEncryption(base, keys), base.encryption)
  assert.equal(base.auth.secret, 'explicit-signing-root')
})

test('database diagnostics and nested telemetry omit credentials, including malformed input', async () => {
  const sentinel = 'SYNTHETIC_PASSWORD_SENTINEL'
  const value = `postgresql://private-user:${sentinel}@127.0.0.1:1/fixture?sslpassword=QUERY_SENTINEL`
  assert.equal(databaseIdentity(value), '127.0.0.1:1/fixture')
  assert.equal(postgresEnvironment(value).PGDATABASE, value)
  await assert.rejects(waitForPostgresReady(value, 0), error => {
    assert.match(String(error), /127.0.0.1:1\/fixture/)
    assert.doesNotMatch(String(error), /SENTINEL|private-user/)
    return true
  })
  const malformed = `postgresql://[${sentinel}`
  assert.throws(() => databaseUrl(malformed), /Invalid Postgres/)
  const child = Object.assign(new Error(`driver failed ${value}`), {
    stdout: sentinel, stderr: sentinel, code: 'ECONNREFUSED', cause: new Error(malformed),
  })
  const telemetry = sanitizeDiagnostic({ exception: safeException(child), breadcrumbs: [{ data: { child } }] })
  const encoded = JSON.stringify(telemetry)
  assert.doesNotMatch(encoded, /SENTINEL|private-user/)
  assert.match(encoded, /ECONNREFUSED/)
})

test('subprocess stdout, stderr, args and causes cannot leak through the failure boundary', () => {
  const sentinel = 'SYNTHETIC_CHILD_SECRET'
  registerDiagnosticSecret(sentinel)
  const captured: string[] = []
  const stdout = process.stdout.write.bind(process.stdout)
  const stderr = process.stderr.write.bind(process.stderr)
  const capture = (chunk: string): boolean => { captured.push(String(chunk)); return true }
  process.stdout.write = capture as typeof process.stdout.write
  process.stderr.write = capture as typeof process.stderr.write
  try {
    assert.throws(() => runChecked(process.execPath, ['-e',
      `console.log('${sentinel}'); console.error('${sentinel}'); process.exit(7)`,
    ]), error => {
      assert.match(String(error), /exit 7/)
      captured.push(JSON.stringify(sanitizeDiagnostic({ error: safeException(error) })))
      return true
    })
  } finally { process.stdout.write = stdout; process.stderr.write = stderr }
  assert.doesNotMatch(captured.join(''), /SYNTHETIC_CHILD_SECRET/)
})
