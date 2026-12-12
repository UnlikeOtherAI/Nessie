import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import {
  createUiTestClassifier,
  isUiTest,
  selectAffectedUnitTests,
  selectTests,
} from './run-tests.mjs'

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

test('selectAffectedUnitTests tracks transitive imports, source reads, tree-walkers, deleted files, and global fallbacks', t => {
  const workspaceRoot = mkdtempSync(join(tmpdir(), 'nessie-admin-graph-'))
  t.after(() => rmSync(workspaceRoot, { recursive: true, force: true }))

  const adminDir = join(workspaceRoot, 'admin')
  const writeWorkspaceFile = (relPath, content) => {
    const full = join(workspaceRoot, relPath)
    mkdirSync(join(full, '..'), { recursive: true })
    writeFileSync(full, content)
  }

  writeWorkspaceFile('admin/src/core.ts', 'export const coreValue = 1\n')
  writeWorkspaceFile('admin/src/feature.ts', "import { coreValue } from './core'\nexport const feat = coreValue\n")
  writeWorkspaceFile('admin/src/router.tsx', "import { coreValue } from './core'\nexport const route = coreValue\n")
  writeWorkspaceFile('admin/src/inspected.tsx', 'export const Inspected = () => null\n')
  writeWorkspaceFile('admin/src/unrelated.ts', 'export const unrelated = true\n')
  writeWorkspaceFile('admin/src/i18n/en.json', '{"hello":"Hello"}\n')
  writeWorkspaceFile('admin/test/support/helper.ts', 'export const supportHelper = true\n')
  writeWorkspaceFile('admin/test/feature.test.ts', "import { feat } from '../src/feature'\nvoid feat\n")
  writeWorkspaceFile(
    'admin/test/inspected.test.ts',
    "import { readFileSync } from 'node:fs'\nreadFileSync(new URL('../src/inspected.tsx', import.meta.url), 'utf8')\n",
  )
  writeWorkspaceFile(
    'admin/test/router-read.test.ts',
    "import { readFileSync } from 'node:fs'\nconst s = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')\ns('router.tsx')\n",
  )
  writeWorkspaceFile('admin/test/unrelated.test.ts', "import { unrelated } from '../src/unrelated'\nvoid unrelated\n")
  writeWorkspaceFile('admin/test/deleted-importer.test.ts', "import { gone } from '../src/removed'\nvoid gone\n")
  writeWorkspaceFile(
    'admin/test/ui-feature.test.tsx',
    "import { JSDOM } from 'jsdom'\nimport { coreValue } from '../src/core'\nvoid JSDOM; void coreValue\n",
  )
  writeWorkspaceFile(
    'admin/test/walk-invariant.test.ts',
    "import { readdirSync } from 'node:fs'\nreaddirSync(new URL('../src', import.meta.url))\n",
  )

  const select = (changedFiles) => selectAffectedUnitTests({
    changedFiles,
    adminDir,
    repoRoot: workspaceRoot,
    memoize: false,
  })

  // Empty & E2E-only edits run zero unit tests cleanly.
  assert.deepEqual(select([]).testFiles, [])
  const e2eOnly = select(['admin/e2e/navigation/run.mjs'])
  assert.equal(e2eOnly.mode, 'scoped')
  assert.deepEqual(e2eOnly.testFiles, [])

  // Transitive runtime imports pull dependents + tree-walkers, without UI tests or readFileSync-only router readers.
  const coreChange = select(['admin/src/core.ts'])
  assert.equal(coreChange.mode, 'scoped')
  assert.deepEqual(coreChange.testFiles, ['test/feature.test.ts', 'test/walk-invariant.test.ts'])

  // Editing router.tsx directly pulls its readFileSync inspector + tree-walker.
  const routerChange = select(['admin/src/router.tsx'])
  assert.equal(routerChange.mode, 'scoped')
  assert.deepEqual(routerChange.testFiles, ['test/router-read.test.ts', 'test/walk-invariant.test.ts'])

  // Editing inspected.tsx pulls inspected.test.ts + tree-walker.
  const inspectedChange = select(['admin/src/inspected.tsx'])
  assert.equal(inspectedChange.mode, 'scoped')
  assert.deepEqual(inspectedChange.testFiles, ['test/inspected.test.ts', 'test/walk-invariant.test.ts'])

  // Editing only a unit test does NOT trigger tree-walkers unless it's a tree-walker itself.
  const testOnly = select(['admin/test/unrelated.test.ts'])
  assert.equal(testOnly.mode, 'scoped')
  assert.deepEqual(testOnly.testFiles, ['test/unrelated.test.ts'])

  // Deleted module path still matches tests that import it.
  const deleted = select(['admin/src/removed.ts'])
  assert.equal(deleted.mode, 'scoped')
  assert.deepEqual(deleted.testFiles, ['test/deleted-importer.test.ts', 'test/walk-invariant.test.ts'])

  // Global triggers return mode === 'all' with all 6 non-UI unit tests (never the UI test).
  for (const globalFile of [
    'admin/src/i18n/en.json',
    'admin/test/support/helper.ts',
    'admin/package.json',
    'admin/tsconfig.json',
    'admin/vite.config.ts',
    'admin/scripts/run-tests.mjs',
    'packages/schemas/src/index.ts',
    'api/prisma/schema.prisma',
    'package.json',
  ]) {
    const res = select([globalFile])
    assert.equal(res.mode, 'all', globalFile)
    assert.equal(res.testFiles.includes('test/ui-feature.test.tsx'), false, globalFile)
    assert.equal(res.testFiles.length, 6, globalFile)
  }
})

test('selectAffectedUnitTests narrows real @nessie/admin unit tests for targeted src edits while keeping invariants', () => {
  const result = selectAffectedUnitTests({ changedFiles: ['admin/src/facades/finance-cash/api.ts'] })
  assert.equal(result.mode, 'scoped')
  assert.ok(result.testFiles.length > 0 && result.testFiles.length < 60, `unexpected count ${result.testFiles.length}`)
  for (const expected of [
    'test/finance-cash-submit.test.ts',
    'test/finance-cash-receipt-category.test.ts',
    'test/query-key-invariants.test.ts',
    'test/mutation-feedback.test.ts',
    'test/site-agent-pilot.test.ts',
    'test/admin-menu-model.test.ts',
    'test/finance-page-help.test.ts',
    'test/component-ownership.test.ts',
  ]) {
    assert.equal(result.testFiles.includes(expected), true, `missing expected test ${expected}`)
  }
  assert.equal(result.testFiles.includes('test/finance-drafts-ui.test.tsx'), false)
  assert.equal(result.testFiles.includes('test/board-contract.test.ts'), false)
})
