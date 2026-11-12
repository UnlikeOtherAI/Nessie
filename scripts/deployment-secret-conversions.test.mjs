import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const root = fileURLToPath(new URL('..', import.meta.url))
const linux = process.platform === 'linux'
const scoped = (name, run) => test(name, { skip: !linux, timeout: 15_000 }, run)
const fixture = t => {
  const directory = mkdtempSync(join(tmpdir(), 'nessie-secret-conversions-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const state = join(directory, 'state')
  mkdirSync(state)
  const compose = join(directory, 'compose')
  writeFileSync(compose, `#!/usr/bin/env bash
set -euo pipefail
if [ "$1" = exec ]; then printf '%s\\n' "$TEST_PENDING"; exit 0; fi
printf '%s\\n' "$*" >> "$TEST_DIRECTORY/calls"
if [[ "$*" == *protect-mcp-transports* && "$TEST_MCP_FAIL" = yes ]]; then exit 7; fi
`, { mode: 0o700 })
  const run = (overrides = {}) => spawnSync('bash', ['-c', `
set -euo pipefail
source "$1/infrastructure/compose/deployment-state.sh"
source "$1/infrastructure/compose/secret-conversions.sh"
DEPLOYMENT_STATE="$TEST_DIRECTORY/state"
COMPOSE="$TEST_DIRECTORY/compose"
migration_history_exists="$TEST_HISTORY"
incompatible_pending=f
running_service_containers() { printf '%s' "$TEST_HOLDERS"; }
prepare_secret_conversions
printf '%s' "$incompatible_pending" > "$TEST_DIRECTORY/drain"
[ "$TEST_PREPARE_ONLY" = yes ] || complete_secret_conversions
`, '_', root], { encoding: 'utf8', env: { ...process.env, TEST_DIRECTORY: directory,
    TEST_PENDING: 't', TEST_HISTORY: 't', TEST_HOLDERS: '', TEST_MCP_FAIL: 'no', TEST_PREPARE_ONLY: 'no', ...overrides } })
  return { directory, marker: join(state, 'credential-conversion-pending'), run,
    read: name => readFileSync(join(directory, name), 'utf8') }
}

scoped('an interrupted application conversion repeats the drain after SQL is complete', t => {
  const f = fixture(t)
  const failed = f.run({ TEST_MCP_FAIL: 'yes' })
  assert.notEqual(failed.status, 0)
  assert.ok(existsSync(f.marker))
  assert.equal(f.read('drain'), 't')
  const retry = f.run({ TEST_PENDING: 'f' })
  assert.equal(retry.status, 0, retry.stderr)
  assert.equal(f.read('drain'), 't')
  assert.equal(existsSync(f.marker), false)
  const calls = f.read('calls').trim().split('\n')
  assert.equal(calls.length, 4)
  assert.match(calls[0], /migrate-trigger-signing-secrets/)
  assert.match(calls[1], /protect-mcp-transports/)
  const ordinary = f.run({ TEST_PENDING: 'f' })
  assert.equal(ordinary.status, 0, ordinary.stderr)
  assert.equal(f.read('drain'), 'f')
  assert.equal(f.read('calls').trim().split('\n').length, 4)
})

scoped('live holders prevent conversion and retain recovery state', t => {
  const f = fixture(t)
  const result = f.run({ TEST_HOLDERS: 'old-worker' })
  assert.notEqual(result.status, 0)
  assert.ok(existsSync(f.marker))
  assert.equal(existsSync(join(f.directory, 'calls')), false)
})

scoped('fresh installations convert and malformed history cannot grant rollout', t => {
  const f = fixture(t)
  assert.equal(f.run({ TEST_HISTORY: 'f' }).status, 0)
  assert.equal(f.read('drain'), 't')
  assert.notEqual(f.run({ TEST_PENDING: '' }).status, 0)
  writeFileSync(f.marker, 'unknown conversion')
  assert.notEqual(f.run({ TEST_PENDING: 'f' }).status, 0)
})
