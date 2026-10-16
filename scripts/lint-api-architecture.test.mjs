import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { analyzeApi, compareBaseline } from './lint-api-architecture.mjs'

async function fixture(files) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'nessie-api-architecture-'))
  const apiRoot = path.join(root, 'api')
  await mkdir(path.join(apiRoot, 'src'), { recursive: true })
  await writeFile(path.join(apiRoot, 'tsconfig.json'), JSON.stringify({
    compilerOptions: {
      module: 'NodeNext',
      moduleResolution: 'NodeNext',
      baseUrl: '.',
      paths: { '@api/*': ['src/*'] },
    },
    include: ['src/**/*.ts'],
  }))
  for (const [name, source] of Object.entries(files)) {
    const file = path.join(apiRoot, 'src', name)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, source)
  }
  return { apiRoot, cleanup: () => rm(root, { recursive: true, force: true }) }
}

test('resolves aliased type imports, import types, re-exports and dynamic imports', async () => {
  const sample = await fixture({
    'services/consumer.ts': "export type { RouteDeps as AliasDeps } from '@api/routes/types.js'\ntype InlineDeps = import('@api/routes/types.js').RouteDeps\nvoid import('@api/routes/runtime.js')\n",
    'routes/types.ts': 'export type RouteDeps = { requestId: string }\n',
    'routes/runtime.ts': 'export const ready = true\n',
  })
  try {
    const result = await analyzeApi(sample.apiRoot)
    assert.deepEqual(result.forbiddenEdges, [
      { from: 'services/consumer.ts', to: 'routes/runtime.ts', importKind: 'value' },
      { from: 'services/consumer.ts', to: 'routes/types.ts', importKind: 'type' },
    ])
    assert.deepEqual(result.valueCycles, [])
  } finally {
    await sample.cleanup()
  }
})

test('an inline import type alone triggers the service ownership rule', async () => {
  const sample = await fixture({
    'services/consumer.ts': "type RouteContract = import('../routes/types.js').RouteDeps\nexport type ConsumerDeps = RouteContract\n",
    'routes/types.ts': 'export type RouteDeps = { requestId: string }\n',
  })
  try {
    const result = await analyzeApi(sample.apiRoot)
    assert.deepEqual(result.forbiddenEdges, [
      { from: 'services/consumer.ts', to: 'routes/types.ts', importKind: 'type' },
    ])
    assert.deepEqual(result.valueCycles, [])
  } finally {
    await sample.cleanup()
  }
})

test('reports value import cycles and ignores a type-only cycle', async () => {
  const sample = await fixture({
    'services/a.ts': "import { b } from './b.js'\nexport const a = b\n",
    'services/b.ts': "import { a } from './a.js'\nexport const b = a\n",
    'contracts/c.ts': "import type { D } from './d.js'\nexport type C = D\n",
    'contracts/d.ts': "import type { C } from './c.js'\nexport type D = C\n",
  })
  try {
    const result = await analyzeApi(sample.apiRoot)
    assert.equal(result.valueCycles.length, 1)
    assert.deepEqual(result.valueCycles[0].edges, [
      { from: 'services/a.ts', to: 'services/b.ts' },
      { from: 'services/b.ts', to: 'services/a.ts' },
    ])
  } finally {
    await sample.cleanup()
  }
})

test('rejects a growing baseline and a stale baseline entry', () => {
  const baseline = {
    forbiddenEdges: [{ from: 'services/agent-card-executor-review.ts', to: 'routes/types.ts', importKind: 'type', reason: 'legacy' }],
    valueCycles: [],
  }
  const actual = {
    forbiddenEdges: [
      { from: 'services/agent-card-executor-review.ts', to: 'routes/types.ts', importKind: 'type' },
      { from: 'services/new.ts', to: 'routes/types.ts', importKind: 'type' },
    ],
    valueCycles: [{ edges: [{ from: 'services/a.ts', to: 'services/b.ts' }, { from: 'services/b.ts', to: 'services/a.ts' }] }],
  }
  const errors = compareBaseline(actual, baseline)
  assert.equal(errors.length, 2)
  assert.ok(errors.some((error) => /new forbidden edge/.test(error)))
  assert.ok(errors.some((error) => /new value cycle/.test(error)))

  const stale = compareBaseline({ forbiddenEdges: [], valueCycles: [] }, baseline)
  assert.equal(stale.length, 1)
  assert.match(stale[0], /stale baseline edge/)
})

test('rejects source and baseline growing together beyond the immutable seed', () => {
  const oldEdge = { from: 'services/agent-card-executor-review.ts', to: 'routes/types.ts', importKind: 'type' }
  const newEdge = { from: 'services/new.ts', to: 'routes/types.ts', importKind: 'type' }
  const newCycle = { edges: [
    { from: 'services/a.ts', to: 'services/b.ts' },
    { from: 'services/b.ts', to: 'services/a.ts' },
  ] }
  const errors = compareBaseline(
    { forbiddenEdges: [oldEdge, newEdge], valueCycles: [newCycle] },
    {
      forbiddenEdges: [{ ...oldEdge, reason: 'legacy' }, { ...newEdge, reason: 'new exception' }],
      valueCycles: [{ ...newCycle, reason: 'new cycle exception' }],
    },
  )
  assert.equal(errors.length, 2)
  assert.ok(errors.some((error) => /baseline edge exceeds the immutable legacy seed/.test(error)))
  assert.ok(errors.some((error) => /baseline cycle exceeds the immutable legacy seed/.test(error)))
})

test('fails when the TypeScript configuration has parse diagnostics', async () => {
  const sample = await fixture({ 'services/consumer.ts': 'export const ready = true\n' })
  try {
    const configPath = path.join(sample.apiRoot, 'tsconfig.json')
    const invalidConfig = JSON.parse(await (await import('node:fs/promises')).readFile(configPath, 'utf8'))
    invalidConfig.compilerOptions.noSuchOption = true
    await writeFile(configPath, JSON.stringify(invalidConfig))
    await assert.rejects(() => analyzeApi(sample.apiRoot), /Unknown compiler option/)
  } finally {
    await sample.cleanup()
  }
})

test('requires an ownership annotation for each baseline exception', () => {
  const seededEdge = { from: 'services/agent-card-executor-review.ts', to: 'routes/types.ts', importKind: 'type' }
  const errors = compareBaseline(
    { forbiddenEdges: [seededEdge], valueCycles: [] },
    { forbiddenEdges: [seededEdge], valueCycles: [] },
  )
  assert.equal(errors.length, 1)
  assert.match(errors[0], /needs an ownership reason/)
})
