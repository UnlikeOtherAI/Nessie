import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { API_COMPONENT_IDS } from './api-components.mjs'
import { WORKER_UNIT_COMPONENT_IDS } from './worker-components.mjs'
import { buildComponentRunnerPlan as api } from '../api/scripts/run-api-component.mjs'
import { buildComponentRunnerPlan as worker } from '../worker/scripts/run-worker-component.mjs'
import { buildTeamAdminTestPlan as team } from '../packages/team-admin/scripts/run-tests.mjs'
import { encodePrDiff, focusedTests } from './ci-pr-tests.mjs'

test('each focused API component retains DB and unit tests, even on a shared input', () => {
  const env = { CI_PR_DIFF: encodePrDiff(['pnpm-lock.yaml']) }
  const ids = API_COMPONENT_IDS.join(',')
  const unit = api([ids, '--mode=unit'], env)
  const db = api([ids, '--mode=db'], env)
  for (const id of API_COMPONENT_IDS) {
    const tests = api([id], env).testFiles
    assert.ok(tests.some(file => unit.testFiles.includes(file)), id)
    assert.ok(tests.some(file => db.testFiles.includes(file)), id)
  }
  for (const id of WORKER_UNIT_COMPONENT_IDS) assert.ok(worker([id], env).testCount > 0)
  assert.ok(team(['--mode=db'], env).testCount >= 2)
  assert.ok(team(['--mode=unit'], env).testCount > 0)
})

test('include changed tests, matching names and direct imports together with component checks', t => {
  const root = mkdtempSync(join(tmpdir(), 'ci-pr-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'test'))
  const files = ['auth-login-origin', 'auth-logout-exact-session', 'changed', 'importer', 'dynamic', 'route-db', 'unrelated']
    .map(name => 'test/' + name + '.test.ts')
  for (const file of files) writeFileSync(join(root, file), '')
  writeFileSync(join(root, files[3]), "import { check } from '../src/access.js'")
  writeFileSync(join(root, files[4]), "await import('../src/access.js')")
  const diff = encodePrDiff(['api/test/changed.test.ts', 'api/src/access.ts', 'api/src/route.ts'])
  assert.deepEqual(focusedTests(files, 'foundation', root, diff), files.slice(0, -1))
  assert.deepEqual(focusedTests(files, 'foundation', root, ''), files)
  assert.throws(() => focusedTests(files.slice(1), 'foundation', root, diff), /Missing/)
  assert.throws(() => focusedTests(files, 'foundation', root, 'invalid'))
})
