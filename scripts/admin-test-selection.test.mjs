import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { selectTests } from '../admin/scripts/run-tests.mjs'

const renders = ['test/deep-water-dissertation-render.test.tsx', 'test/deep-water-brief-workspace.test.tsx']
test('research helper render files run as UI tests and stay out of unit selection', () => {
  assert.deepEqual(selectTests('ui', renders), renders.map(normalize).sort())
  assert.deepEqual(selectTests('unit', renders), [])
})

test('an empty explicit UI selection fails instead of starting the default Node suite', () => {
  const runner = fileURLToPath(new URL('../admin/scripts/run-tests.mjs', import.meta.url))
  const result = spawnSync(process.execPath, [runner, 'ui', 'test/absent-selection-regression.test.ts'], {
    encoding: 'utf8', timeout: 5000,
  })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /No ui tests matched/)
  assert.equal(result.stdout, '')
})
