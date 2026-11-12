import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { copyDeploymentShell } from './deployment-shell-fixture.js'

/**
 * The standalone worker refuses to start without NESSIE_INTERNAL_SERVICE_SECRET
 * (docs/deployment/configuration.md → "Worker ↔ API internal channel"), so the
 * redeploy generates it on the host once, never prints it, and then proves the
 * worker stays up instead of gating the deploy on the API alone.
 */

const preflight = fileURLToPath(new URL(
  '../../infrastructure/compose/ensure-internal-service-secret.sh',
  import.meta.url,
))

const redeploy = fileURLToPath(new URL(
  '../../infrastructure/compose/redeploy.sh',
  import.meta.url,
))

const withEnvFile = (contents: string) => {
  const directory = mkdtempSync(join(tmpdir(), 'nessie-internal-secret-preflight-'))
  const envFile = join(directory, '.env')
  writeFileSync(envFile, contents)
  return envFile
}

const bashPath = (path: string): string => path
  .replace(/^([A-Za-z]):/u, (_, drive: string) => `/mnt/${drive.toLowerCase()}/`)
  .replaceAll('\\', '/')

const runPreflight = (envFile: string) => spawnSync('bash', [
  bashPath(copyDeploymentShell(preflight, dirname(envFile))), bashPath(envFile),
], {
  encoding: 'utf8',
})

test('the preflight generates a 64-hex internal service secret once and never prints it', () => {
  const envFile = withEnvFile('NESSIE_AUTH_SECRET=auth-root\nNESSIE_DB_PASSWORD=db')

  const result = runPreflight(envFile)

  assert.equal(result.status, 0, result.stderr)
  const staged = readFileSync(envFile, 'utf8')
  const match = /^NESSIE_INTERNAL_SERVICE_SECRET=([a-f0-9]{64})$/mu.exec(staged)
  assert.ok(match, 'the secret is appended on its own line, after the file\'s missing final newline')
  assert.match(staged, /^NESSIE_DB_PASSWORD=db\n/mu)
  assert.doesNotMatch(result.stdout + result.stderr, new RegExp(match![1]!, 'u'))

  const again = runPreflight(envFile)
  assert.equal(again.status, 0, again.stderr)
  assert.equal(readFileSync(envFile, 'utf8'), staged, 'a configured secret is kept, so the API and worker keep agreeing')
})

test('the preflight keeps an operator-configured secret, quoted or not', () => {
  for (const line of [
    `NESSIE_INTERNAL_SERVICE_SECRET=${'s'.repeat(40)}`,
    `NESSIE_INTERNAL_SERVICE_SECRET="${'s'.repeat(40)}"`,
  ]) {
    const contents = `${line}\n`
    const envFile = withEnvFile(contents)
    const result = runPreflight(envFile)
    assert.equal(result.status, 0, result.stderr)
    assert.equal(readFileSync(envFile, 'utf8'), contents)
    assert.doesNotMatch(result.stdout + result.stderr, /ssss/u)
  }
})

test('the preflight fails the deploy on a secret the worker and API would refuse', () => {
  const envFile = withEnvFile('NESSIE_INTERNAL_SERVICE_SECRET=too-short\n')

  const result = runPreflight(envFile)

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /shorter than the 32 characters/u)
  assert.doesNotMatch(result.stdout + result.stderr, /too-short/u)
  assert.equal(readFileSync(envFile, 'utf8'), 'NESSIE_INTERNAL_SERVICE_SECRET=too-short\n')
})

test('redeploy runs the non-executable preflight through Bash and gates on the worker staying up', () => {
  assert.equal(statSync(preflight).mode & 0o111, 0)
  const script = readFileSync(redeploy, 'utf8')
  assert.match(
    script,
    /^bash infrastructure\/compose\/ensure-internal-service-secret\.sh infrastructure\/compose\/\.env$/mu,
  )
  const ringPreflight = script.indexOf('ensure-encryption-key-ring.sh')
  const secretPreflight = script.indexOf('ensure-internal-service-secret.sh infrastructure')
  const migrations = script.indexOf('prisma migrate')
  assert.ok(ringPreflight < secretPreflight && secretPreflight < migrations,
    'the secret is in place before migrations and before any replacement container starts')
  const workerStart = script.indexOf('up -d --no-deps nessie-worker')
  const workerGate = script.indexOf('verify_worker_running\n', workerStart)
  const publicGate = script.indexOf('source infrastructure/compose/verify-deployment.sh')
  assert.ok(workerStart > 0 && workerGate > workerStart && workerGate < publicGate,
    'the worker gate runs after the worker is recreated and before the public-endpoint gate')
  assert.match(script, /RestartCount/u, 'a worker in a restart loop is a failed deploy')
  const syntax = spawnSync('bash', ['-n', bashPath(redeploy)], { encoding: 'utf8' })
  assert.equal(syntax.status, 0, syntax.stderr)
})
