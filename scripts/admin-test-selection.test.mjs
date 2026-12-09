import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { selectTests } from '../admin/scripts/run-tests.mjs'

const runner = fileURLToPath(new URL('../admin/scripts/run-tests.mjs', import.meta.url))
const renders = ['test/deep-water-dissertation-render.test.tsx', 'test/deep-water-brief-workspace.test.tsx']
test('research helper render files run as UI tests and stay out of unit selection', () => {
  assert.deepEqual(selectTests('ui', renders), renders.map(normalize).sort())
  assert.deepEqual(selectTests('unit', renders), [])
})

test('an empty explicit UI selection fails instead of starting the default Node suite', () => {
  const result = spawnSync(process.execPath, [runner, 'ui', 'test/absent-selection-regression.test.ts'], {
    encoding: 'utf8', timeout: 5000,
  })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /No ui tests matched/)
  assert.equal(result.stdout, '')
})

test('unit CLI --changed-files selects affected subset, skips E2E-only edits cleanly, and supports --component', () => {
  const scoped = spawnSync(
    process.execPath,
    [runner, 'unit', '--changed-files', 'admin/src/facades/finance-cash/api.ts', '--list'],
    { encoding: 'utf8', timeout: 60_000 },
  )
  assert.equal(scoped.status, 0, scoped.stderr)
  const scopedFiles = scoped.stdout.trim().split(/\r?\n/).filter(Boolean)
  assert.ok(scopedFiles.length > 0 && scopedFiles.length < 60, `unexpected scoped length ${scopedFiles.length}`)
  assert.equal(scopedFiles.includes('test/finance-cash-submit.test.ts'), true)
  assert.equal(scopedFiles.includes('test/query-key-invariants.test.ts'), true)

  const e2eList = spawnSync(
    process.execPath,
    [runner, 'unit', '--changed-files', 'admin/e2e/navigation/run.mjs', '--list'],
    { encoding: 'utf8', timeout: 60_000 },
  )
  assert.equal(e2eList.status, 0, e2eList.stderr)
  assert.equal(e2eList.stdout.trim(), '')

  const e2eRun = spawnSync(
    process.execPath,
    [runner, 'unit', '--changed-files', 'admin/e2e/navigation/run.mjs'],
    { encoding: 'utf8', timeout: 60_000 },
  )
  assert.equal(e2eRun.status, 0, e2eRun.stderr)
  assert.match(e2eRun.stdout, /0 unit tests affected/)

  const componentList = spawnSync(
    process.execPath,
    [runner, 'unit', '--component', 'finance-clients', '--list'],
    { encoding: 'utf8', timeout: 60_000 },
  )
  assert.equal(componentList.status, 0, componentList.stderr)
  const componentFiles = componentList.stdout.trim().split(/\r?\n/).filter(Boolean)
  assert.ok(componentFiles.length >= 50)
  assert.equal(componentFiles.includes('test/finance-cash-submit.test.ts'), true)
  assert.equal(componentFiles.includes('test/finance-drafts-ui.test.tsx'), false)

  const badComponent = spawnSync(
    process.execPath,
    [runner, 'unit', '--component', 'no-such-component', '--list'],
    { encoding: 'utf8', timeout: 60_000 },
  )
  assert.notEqual(badComponent.status, 0)
})
