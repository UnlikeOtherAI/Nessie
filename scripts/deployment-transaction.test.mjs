import assert from 'node:assert/strict'
import { existsSync, readFileSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { deploymentFixture, linuxDeploymentTools, start, syntheticCredentials, waitForFile } from './deployment-test-fixture.mjs'

const a = 'a'.repeat(40), b = 'b'.repeat(40), c = 'c'.repeat(40), branch = 'd'.repeat(40)
const scoped = (name, fn) => test(name, { skip: !linuxDeploymentTools, timeout: 30_000 }, fn)
const credentials = syntheticCredentials()

scoped('a manual lock excludes source sync, credential installation and activation without losing preflight updates', async t => {
  const f = deploymentFixture(t)
  f.setLive(b)
  const candidate = f.stage(c, branch)
  const envFile = join(f.compose, '.env')
  writeFileSync(envFile, 'NESSIE_AUTH_SECRET=synthetic-authority-root\nPRESERVE=yes\n')
  writeFileSync(join(f.release, 'source-version'), b + '\n')
  // Match metadata deliberately: source identity must depend on contents.
  const timestamp = new Date('2026-01-01T00:00:00.000Z')
  for (const file of [join(f.release, 'source-version'), join(candidate.path, 'source/source-version')]) {
    utimesSync(file, timestamp, timestamp)
  }
  const manual = start('bash', [join(f.policy, 'deployment-lock.sh'), 'bash', '-c', `
    set -euo pipefail
    touch "$TEST_DIRECTORY/manual-entered"
    while [ ! -e "$TEST_DIRECTORY/release-manual" ]; do sleep 0.02; done
    bash "$1/ensure-internal-service-secret.sh" "$1/.env"
  `, '_', f.compose], { env: f.env })
  t.after(() => manual.child.kill())
  await waitForFile(join(f.directory, 'manual-entered'))
  unlinkSync(join(f.directory, 'lock-attempt'))
  writeFileSync(join(f.directory, 'hold-activation'), '')
  const workflow = start('bash', [f.activation, ...candidate.args('automatic', b)], { env: f.env })
  t.after(() => workflow.child.kill())
  workflow.child.stdin.end(credentials)
  await waitForFile(join(f.directory, 'lock-attempt'))
  assert.equal(readFileSync(join(f.release, 'source-version'), 'utf8'), b + '\n')
  assert.equal(readFileSync(envFile, 'utf8'), 'NESSIE_AUTH_SECRET=synthetic-authority-root\nPRESERVE=yes\n')
  assert.equal(existsSync(join(f.state, 'promotion-pending')), false)
  writeFileSync(join(f.directory, 'release-manual'), '')
  assert.equal((await manual.done).status, 0)
  await waitForFile(join(f.directory, 'activation-entered'))
  unlinkSync(join(f.directory, 'lock-attempt'))
  const concurrentInstaller = start('bash', [join(f.compose, 'set-companies-house-api-key.sh')], { env: f.env })
  t.after(() => concurrentInstaller.child.kill())
  concurrentInstaller.child.stdin.end('company_fixture_1234567890\n')
  await waitForFile(join(f.directory, 'lock-attempt'))
  assert.ok(!readFileSync(envFile, 'utf8').includes('company_fixture_1234567890'))
  unlinkSync(join(f.directory, 'hold-activation'))
  const result = await workflow.done
  assert.equal(result.status, 0, result.stderr)
  assert.equal((await concurrentInstaller.done).status, 0)
  const updated = readFileSync(envFile, 'utf8')
  for (const key of ['NESSIE_INTERNAL_SERVICE_SECRET', 'LEDGER_PROXY_TOKEN', 'UOA_BILLING_APP_KEY_NESSIE',
    'NESSIE_BOARD_GITHUB_CLIENT_SECRET', 'NESSIE_COMPANIES_HOUSE_API_KEY']) assert.match(updated, new RegExp(`^${key}=`, 'm'))
  assert.match(updated, /^PRESERVE=yes$/m)
  assert.equal(readFileSync(join(f.release, 'source-version'), 'utf8'), c + '\n')
  assert.equal(f.readLive().stdout, `v1 ${c} ${branch}\n`)
  assert.ok(!result.stdout.includes('synthetic-registry-token'))
})

scoped('stale live state and rejected authority stop before active source or credential writes', t => {
  const f = deploymentFixture(t)
  f.setLive(c)
  const candidate = f.stage(a)
  const envFile = join(f.compose, '.env')
  writeFileSync(envFile, 'PRESERVE=yes\n')
  writeFileSync(join(f.release, 'source-version'), c)
  const stale = f.run(f.activation, candidate.args('automatic', b), credentials)
  assert.notEqual(stale.status, 0)
  assert.match(stale.stderr, /changed since the gate/)
  writeFileSync(join(f.directory, 'reject-authority'), '')
  assert.notEqual(f.run(f.activation, candidate.args('manual', 'unknown'), credentials).status, 0)
  assert.equal(readFileSync(envFile, 'utf8'), 'PRESERVE=yes\n')
  assert.equal(readFileSync(join(f.release, 'source-version'), 'utf8'), c)
  assert.equal(existsSync(join(f.state, 'promotion-pending')), false)
})

scoped('a failed activation preserves the pending barrier and an explicit verified retry completes it', t => {
  const f = deploymentFixture(t)
  f.setLive(b)
  const candidate = f.stage(c, branch)
  writeFileSync(join(f.compose, '.env'), 'PRESERVE=yes\n')
  writeFileSync(join(f.directory, 'fail-activation'), '')
  const failed = f.run(f.activation, candidate.args('automatic', b), credentials)
  assert.equal(failed.status, 73, failed.stderr)
  assert.equal(readFileSync(join(f.state, 'live-revision'), 'utf8'), `v1 ${b} ${b}\n`)
  assert.equal(f.readLive().status, 1)
  assert.notEqual(f.run(f.activation, candidate.args('automatic', b), credentials).status, 0)
  unlinkSync(join(f.directory, 'fail-activation'))
  const retry = f.run(f.activation, candidate.args('manual', 'unknown'), credentials)
  assert.equal(retry.status, 0, retry.stderr)
  assert.equal(f.readLive().stdout, `v1 ${c} ${branch}\n`)
})

scoped('success before durable record write cannot expose the older success record', t => {
  const f = deploymentFixture(t)
  f.setLive(b)
  const candidate = f.stage(c)
  writeFileSync(join(f.compose, '.env'), 'PRESERVE=yes\n')
  writeFileSync(join(f.bin, 'sync'), '#!/usr/bin/env bash\n[[ "$*" != *live-revision.* ]] || exit 74\nexec /usr/bin/sync "$@"\n', { mode: 0o700 })
  const result = f.run(f.activation, candidate.args('automatic', b), credentials)
  assert.equal(result.status, 74, result.stderr)
  assert.equal(readFileSync(f.runtime, 'utf8'), `${c}\n${c}\n`)
  assert.equal(readFileSync(join(f.state, 'live-revision'), 'utf8'), `v1 ${b} ${b}\n`)
  assert.equal(f.readLive().status, 1)
  const older = f.stage(a)
  assert.notEqual(f.run(f.activation, older.args('automatic', b), credentials).status, 0)
})

scoped('missing or malformed records and independently changed containers fail closed', t => {
  const f = deploymentFixture(t)
  assert.equal(f.readLive().status, 1)
  writeFileSync(join(f.state, 'live-revision'), 'invalid\n')
  assert.equal(f.readLive().status, 1)
  f.setLive(b)
  writeFileSync(f.runtime, `${a}\n${a}\n`)
  assert.equal(f.readLive().status, 1)
  f.setLive(b, branch)
  assert.equal(f.readLive().stdout, `v1 ${b} ${branch}\n`)
})

scoped('an inherited flag without the actual lock descriptor cannot write configuration', t => {
  const f = deploymentFixture(t)
  const envFile = join(f.compose, '.env')
  writeFileSync(envFile, 'PRESERVE=yes\n')
  const result = f.run(join(f.compose, 'set-ledger-app-key.sh'), [], 'lk_' + 'l'.repeat(32) + '\n', {
    _NESSIE_DEPLOY_LOCK_INHERITED: '1',
  })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /Invalid inherited deployment lock/)
  assert.equal(readFileSync(envFile, 'utf8'), 'PRESERVE=yes\n')
})
