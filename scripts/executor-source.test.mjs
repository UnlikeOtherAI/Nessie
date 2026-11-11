import assert from 'node:assert/strict'
import test from 'node:test'
import { expandExecutorChanges, readRepositoryFile, verifyExecutorSource } from './executor-source.mjs'
import { scopesForFiles } from './ci-scope.mjs'

const old = 'a'.repeat(40)
const current = 'b'.repeat(40)
const commands = []
const run = (args, cwd) => {
  commands.push({ args, cwd })
  if (args[0] === 'ls-tree') return `160000 commit ${args[1] === 'base' ? old : current}\texecutor`
  if (args[0] === 'diff') return 'README.md\npackages/protocol/src/executor.ts'
  if (args[0] === 'show') return 'public contract'
  if (args[0] === 'ls-files') return `160000 ${current} 0\texecutor`
  if (args[0] === 'rev-parse') return current
  return ''
}

test('source pins expand to their actual files before component and package selection', () => {
  commands.length = 0
  assert.deepEqual(expandExecutorChanges(['executor', 'api/src/example.ts'], 'base', 'HEAD', run), [
    'api/src/example.ts', 'executor/README.md', 'executor/packages/protocol/src/executor.ts',
  ])
  assert.ok(commands.some(({ args, cwd }) => args[0] === 'diff' && args[3] === current && cwd.endsWith('executor')))
  assert.deepEqual(expandExecutorChanges(['docs/example.md'], 'base', 'HEAD', run), ['docs/example.md'])
})

test('gitlink compiler and configuration changes reach every production image scope', () => {
  for (const changed of ['scripts/compile.mjs', 'tsconfig.base.json', 'src/index.ts']) {
    const files = expandExecutorChanges(['executor'], 'base', 'HEAD', (args, cwd) =>
      args[0] === 'diff' ? changed : run(args, cwd))
    assert.deepEqual(files, [`executor/${changed}`])
    const scope = scopesForFiles(files)
    for (const image of ['app', 'admin', 'web']) {
      assert.equal(scope[`image_${image}`], changed !== 'src/index.ts', `${changed}: ${image}`)
    }
  }
})

test('previous source bytes are read from the public commit rather than the private gitlink', () => {
  commands.length = 0
  assert.equal(readRepositoryFile('base', 'executor/package.json', run), 'public contract')
  assert.ok(commands.some(({ args, cwd }) => args[0] === 'show'
    && args[1] === `${old}:package.json` && cwd.endsWith('executor')))
})

test('source verification rejects a checkout that differs from its reviewed pin', () => {
  assert.equal(verifyExecutorSource(run), current)
  assert.throws(() => verifyExecutorSource((args, cwd) => args[0] === 'rev-parse' ? old : run(args, cwd)),
    /differs from its staged source pin/)
  assert.throws(() => verifyExecutorSource((args, cwd) => args[0] === 'status' ? ' M src/index.ts' : run(args, cwd)),
    /uncommitted source changes/)
})

test('a first gitlink includes the full public tree and an unavailable previous object is fetched', () => {
  let fetched = false
  const first = (args, cwd) => {
    if (args[0] === 'ls-tree' && args[1] === 'base') return '040000 tree hash\texecutor'
    if (args[0] === 'ls-tree' && args[1] === '-r') return 'src/index.ts\npackages/protocol/src/index.ts'
    return run(args, cwd)
  }
  assert.deepEqual(expandExecutorChanges(['executor'], 'base', 'HEAD', first), [
    'executor/src/index.ts', 'executor/packages/protocol/src/index.ts',
  ])
  expandExecutorChanges(['executor'], 'base', 'HEAD', (args, cwd) => {
    if (args[0] === 'cat-file' && args[2] === `${old}^{commit}` && !fetched) throw new Error('shallow source checkout')
    if (args[0] === 'fetch') fetched = true
    return run(args, cwd)
  })
  assert.equal(fetched, true)
})
