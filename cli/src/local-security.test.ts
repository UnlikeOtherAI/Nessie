import assert from 'node:assert/strict'
import test from 'node:test'
import { databaseIdentity, databaseUrl, postgresEnvironment, waitForPostgresReady } from './local-database.js'
import { registerDiagnosticSecret, safeException, sanitizeDiagnostic } from './diagnostics.js'
import { runChecked } from './local-process.js'

test('database diagnostics and nested telemetry omit credentials, including malformed input', async () => {
  const sentinel = 'SYNTHETIC_PASSWORD_SENTINEL'
  const value = `postgresql://private-user:${sentinel}@127.0.0.1:1/fixture?sslpassword=QUERY_SENTINEL`
  assert.equal(databaseIdentity(value), '127.0.0.1:1/fixture')
  const environment = postgresEnvironment(value)
  assert.equal(environment.PGDATABASE, 'fixture')
  assert.equal(environment.PGHOST, '127.0.0.1')
  assert.equal(environment.PGPORT, '1')
  assert.equal(environment.PGPASSWORD, sentinel)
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
