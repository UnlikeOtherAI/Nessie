import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { CliExpectedError } from '../src/expected-error.js'
import {
  LAN_BIND_HOST,
  LOOPBACK_BIND_HOST,
  resolveBindHost,
  resolveLanAddresses,
} from '../src/local-config.js'
import { databaseAddress, waitForPostgresReady } from '../src/local-postgres.js'
import { runChecked } from '../src/local-subprocess.js'
import { resolveLocalAuthConfig, resolveLocalAuthSecret, spawnDetachedService, waitForHttp } from '../src/local.js'

test('a missing detached executable rejects through the caller', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nessie-cli-'))
  try {
    await assert.rejects(
      spawnDetachedService('api', dir, join(dir, 'missing-executable'), [], process.env, join(dir, 'api.log')),
      CliExpectedError,
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('database diagnostics retain only host and port', async () => {
  const url = 'postgresql://private-user:private-pass@[::1]:5544/private-db?sslpassword=private-query'
  assert.equal(databaseAddress(url), '[::1]:5544')
  assert.equal(databaseAddress('postgres://localhost/project'), 'localhost:5432')
  assert.throws(() => databaseAddress('postgres://private-user:private-pass@localhost:bad'), {
    message: 'DATABASE_URL is not a valid Postgres connection URL',
  })
  await assert.rejects(waitForPostgresReady(url, 0), {
    message: 'Timed out waiting for Postgres readiness at [::1]:5544',
  })
})

test('readiness aborts a stalled HTTP request and accepts an authenticated endpoint', async () => {
  const server = createServer((request, response) => {
    if (request.url === '/ready') response.writeHead(401).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const base = `http://127.0.0.1:${address.port}`
  try {
    await waitForHttp(`${base}/ready`, undefined, 1_000)
    await assert.rejects(waitForHttp(`${base}/stalled`, undefined, 50), { message: `Timed out waiting for ${base}/stalled` })
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => { server.close(() => resolve()) })
  }
})

test('subprocess signal exits are expected failures with a signal name', { skip: process.platform === 'win32' }, () => {
  assert.throws(() => runChecked(process.execPath, ['-e', 'process.kill(process.pid, "SIGTERM")'], { stdio: 'pipe' }), {
    message: `${process.execPath} terminated by SIGTERM`,
  })
})

test('an invalid local command returns the usage error and a nonzero exit', () => {
  const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url))
  const result = spawnSync(process.execPath, ['--import', 'tsx', entry, 'local', 'unknown'], {
    encoding: 'utf8',
    env: { ...process.env, NESSIE_CLI_SENTRY_DSN: '' },
  })
  assert.ifError(result.error)
  assert.equal(result.status, 1)
  assert.equal(result.stderr.trim(), 'Unknown local command: unknown')
})

test('the CLI installs shared fatal handlers only when reporting is opted in', () => {
  const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url))
  const probe = `data:text/javascript,${encodeURIComponent(`
    const count = process.listenerCount('unhandledRejection')
    process.once('beforeExit', () => {
      console.log('CLI fatal handlers:', process.listenerCount('unhandledRejection') - count)
    })
  `)}`
  for (const [dsn, expected] of [['', 0], ['https://0123456789abcdef@127.0.0.1:1/1', 1]] as const) {
    const result = spawnSync(process.execPath, ['--import', 'tsx', '--import', probe, entry, 'local', 'unknown'], {
      encoding: 'utf8',
      env: { ...process.env, NESSIE_CLI_SENTRY_DSN: dsn },
      timeout: 10_000,
    })
    assert.ifError(result.error)
    assert.equal(result.status, 1)
    assert.equal(result.stdout.trim(), `CLI fatal handlers: ${expected}`)
    assert.equal(result.stderr.trim(), 'Unknown local command: unknown')
  }
})

test('resolveLocalAuthSecret never falls back to the legacy static dev secret', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nessie-cli-secret-'))
  try {
    const configPath = join(dir, 'nessie.config.json')
    const generated = resolveLocalAuthSecret(undefined, configPath)
    assert.notEqual(generated, 'nessie-local-dev-secret')
    assert.ok(generated.length >= 32)
    assert.notEqual(generated, resolveLocalAuthSecret(undefined, configPath))

    writeFileSync(configPath, JSON.stringify({ auth: { secret: 'nessie-local-dev-secret' } }))
    assert.notEqual(resolveLocalAuthSecret(undefined, configPath), 'nessie-local-dev-secret')
    const migrated = resolveLocalAuthConfig(undefined, { keys: {} }, configPath)
    assert.notEqual(migrated.secret, 'nessie-local-dev-secret')
    assert.equal(migrated.encryption?.activeKeyVersion, 'local-v2')
    assert.equal(migrated.encryption?.keys['local-ephemeral'], 'nessie-local-dev-secret')
    assert.equal(migrated.encryption?.keys['local-v2'], migrated.secret)
    assert.equal(migrated.encryption?.legacyKey, 'nessie-local-dev-secret')

    writeFileSync(configPath, JSON.stringify({ auth: { secret: generated } }))
    assert.equal(resolveLocalAuthSecret(undefined, configPath), generated)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('local bind host defaults to loopback and enables LAN only with --lan', () => {
  assert.equal(resolveBindHost([]), LOOPBACK_BIND_HOST)
  assert.equal(resolveBindHost(['--no-docker', '--no-open']), '127.0.0.1')
  assert.equal(resolveBindHost(['--lan']), LAN_BIND_HOST)
  assert.equal(resolveBindHost(['--docker', '--lan']), '0.0.0.0')

  const lan = resolveLanAddresses({
    lo0: [{
      address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4',
      mac: '00:00:00:00:00:00', internal: true, cidr: '127.0.0.1/8',
    }],
    en0: [
      {
        address: 'fe80::1', netmask: 'ffff::', family: 'IPv6',
        mac: '00:00:00:00:00:01', internal: false, cidr: 'fe80::1/64', scopeid: 0,
      },
      {
        address: '192.168.1.42', netmask: '255.255.255.0', family: 'IPv4',
        mac: '00:00:00:00:00:01', internal: false, cidr: '192.168.1.42/24',
      },
      {
        address: '10.0.0.5', netmask: '255.255.255.0', family: 'IPv4',
        mac: '00:00:00:00:00:02', internal: false, cidr: '10.0.0.5/24',
      },
    ],
  })
  assert.deepEqual(lan, ['10.0.0.5', '192.168.1.42'])
})
