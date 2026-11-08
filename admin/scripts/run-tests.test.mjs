import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { isUiTest, selectTests } from './run-tests.mjs'

const sources = (files, work) => {
  const directory = mkdtempSync(join(tmpdir(), 'nessie-test-kind-'))
  try {
    for (const [name, source] of Object.entries(files)) writeFileSync(join(directory, name), source)
    work(directory)
  } finally {
    for (const name of Object.keys(files)) unlinkSync(join(directory, name))
    rmdirSync(directory)
  }
}
test('an indirect component fixture stays outside the unit test selection', () => {
  sources({ 'fixture.ts': "import { createRoot } from 'react-dom/client'", 'test.ts': '' }, directory => {
    assert.equal(isUiTest("import { mount } from './fixture'", join(directory, 'test.ts')), true)
    assert.equal(isUiTest("await import('./fixture.js')", join(directory, 'test.ts')), true)
  })
  assert.deepEqual(selectTests('unit', [join('test', 'finance-drafts-ui.test.tsx')]), [])
  assert.deepEqual(selectTests('ui', ['test/finance-drafts-ui.test.tsx']), [join('test', 'finance-drafts-ui.test.tsx')])
})
test('side-effect and re-export fixtures carry rendering through a cycle', () => {
  sources({ 'one.ts': "export * from './two'", 'two.ts': "import './one'; import './renderer'",
    'renderer.ts': "import { JSDOM } from 'jsdom'", 'test.ts': '' }, directory => {
    assert.equal(isUiTest("import './one'", join(directory, 'test.ts')), true)
  })
})
test('machine-only helper cycles and unavailable optional imports remain unit tests', () => {
  sources({ 'one.ts': "export * from './two'", 'two.ts': "import './one'", 'test.ts': '' }, directory => {
    assert.equal(isUiTest("import './one'; import './absent'", join(directory, 'test.ts')), false)
  })
})
