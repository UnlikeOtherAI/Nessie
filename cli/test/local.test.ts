import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { CliExpectedError } from '../src/expected-error.js'
import { spawnDetachedService } from '../src/local.js'

test('a missing detached executable rejects through the caller', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nessie-cli-'))
  try {
    await assert.rejects(
      spawnDetachedService('api', join(dir, 'api.log'), dir, join(dir, 'missing-executable'), [], process.env),
      CliExpectedError,
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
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
