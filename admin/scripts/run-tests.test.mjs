import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { createUiTestClassifier, isUiTest, selectTests } from './run-tests.mjs'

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
test('circular UI imports never poison memoized results regardless of traversal order', () => {
  sources({
    'a.ts': "import './b'; import './renderer'",
    'b.ts': "import './a'",
    'c.ts': "import './d'",
    'd.ts': "import './c'",
    'renderer.ts': "import { JSDOM } from 'jsdom'",
    'test.ts': '',
  }, directory => {
    // Visit a.ts first (which enters b.ts while a.ts is still on the active stack),
    // then query b.ts directly on the same classifier instance.
    const fromAFirst = createUiTestClassifier()
    assert.equal(fromAFirst.isUiTest("import './a'", join(directory, 'test.ts')), true)
    assert.equal(fromAFirst.isUiTest("import './b'", join(directory, 'test.ts')), true)
    assert.equal(fromAFirst.isFileUi(join(directory, 'b.ts')), true)
    assert.equal(fromAFirst.isFileUi(join(directory, 'a.ts')), true)

    // Visit b.ts first, then a.ts.
    const fromBFirst = createUiTestClassifier()
    assert.equal(fromBFirst.isUiTest("import './b'", join(directory, 'test.ts')), true)
    assert.equal(fromBFirst.isUiTest("import './a'", join(directory, 'test.ts')), true)

    // Pure non-UI cycle stays false on repeated queries.
    assert.equal(fromAFirst.isUiTest("import './c'", join(directory, 'test.ts')), false)
    assert.equal(fromAFirst.isUiTest("import './d'", join(directory, 'test.ts')), false)
  })
})
test('memoized classifier parses each shared module at most once across diamond and cyclic imports', () => {
  sources({
    'shared.ts': "import './cycleA'; import './renderer'",
    'cycleA.ts': "import './cycleB'",
    'cycleB.ts': "import './cycleA'",
    'renderer.ts': "import { renderToString } from 'react-dom/server'",
    't1.ts': "import './shared'; import './cycleB'",
    't2.ts': "import './cycleA'; import './shared'",
    't3.ts': "import './cycleB'",
  }, directory => {
    const reads = new Map()
    const classifier = createUiTestClassifier({
      readFile: file => {
        const key = resolve(file)
        reads.set(key, (reads.get(key) ?? 0) + 1)
        return readFileSync(key, 'utf8')
      },
      isFile: file => {
        try { return statSync(file).isFile() } catch { return false }
      },
    })
    assert.equal(classifier.isFileUi(join(directory, 't1.ts')), true)
    assert.equal(classifier.isFileUi(join(directory, 't2.ts')), true)
    assert.equal(classifier.isFileUi(join(directory, 't3.ts')), false)
    assert.equal(classifier.isFileUi(join(directory, 't1.ts')), true)
    assert.equal(classifier.isFileUi(join(directory, 't3.ts')), false)
    for (const file of ['shared.ts', 'cycleA.ts', 'cycleB.ts', 'renderer.ts', 't1.ts', 't2.ts', 't3.ts']) {
      assert.equal(reads.get(resolve(directory, file)), 1, `${file} should be read exactly once`)
    }
  })
})
