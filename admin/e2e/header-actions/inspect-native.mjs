// Inspect genuine published descriptors using both exact partition implementations.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import ts from 'typescript'
import { readFileSync } from 'node:fs'

const root = resolve(import.meta.dirname, '../../..')
const source = execFileSync('git', ['show', 'c004348f:mobile/src/lib/native-screen-bar.ts'], { cwd: root, encoding: 'utf8' })
const load = async source => {
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText
  return (await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)).partitionNativeScreenBarItems
}
const before = await load(source)
const after = await load(readFileSync(resolve(root, 'mobile/src/lib/native-screen-bar.ts'), 'utf8'))
const url = process.env.NESSIE_NATIVE_CONTROL_URL ?? 'http://localhost:5497/api/__header-fixture/control'
const state = await fetch(url).then(response => response.json())
assert.ok(state.descriptor, 'Actual native page descriptor is not ready')
const { path } = state.descriptor
const bar = state.selection.family === 'shell' ? state.descriptor.shell : state.descriptor.bar
assert.ok(bar, 'Requested actual publisher is not ready')
const ids = items => items.map(item => item.id)
const budgets = [2, 3, Number.POSITIVE_INFINITY].map(budget => {
  const old = before(bar.items, budget), current = after(bar.items, budget)
  assert.deepEqual(ids(old.visible).sort(), ids(current.visible).sort(), 'Retained subset changed')
  assert.deepEqual(ids(old.overflow).sort(), ids(current.overflow).sort(), 'Overflow subset changed')
  const original = { visible: ids(old.visible), overflow: ids(old.overflow) }
  const final = { visible: ids(current.visible), overflow: ids(current.overflow) }
  return { budget: Number.isFinite(budget) ? budget : 'infinite',
    changed: JSON.stringify(original) !== JSON.stringify(final), before: original, after: final }
})
console.log(JSON.stringify({ selection: state.selection, path, title: bar.title, budgets }, null, 2))
