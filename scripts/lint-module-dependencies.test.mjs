import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { posix, resolve, sep } from 'node:path'
import test from 'node:test'
import ts from 'typescript'

const root = resolve(import.meta.dirname, '..')

// Eager ES module edges only. A deferred import does not participate in
// initialization, and a type-only import does not load the target module.
function runtimeImports(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest)
  const imports = []
  for (const node of source.statements) {
    if (!ts.isImportDeclaration(node) && !ts.isExportDeclaration(node)) continue
    if (!node.moduleSpecifier || !ts.isStringLiteral(node.moduleSpecifier)) continue
    const clause = ts.isImportDeclaration(node) ? node.importClause : node
    if (clause?.isTypeOnly) continue
    const bindings = ts.isImportDeclaration(node) ? clause?.namedBindings : node.exportClause
    if (!clause?.name && bindings?.elements?.length && bindings.elements.every(item => item.isTypeOnly)) continue
    imports.push(node.moduleSpecifier.text)
  }
  return imports
}

function moduleGraph(directory) {
  const folder = resolve(root, directory)
  const files = new Set(readdirSync(folder, { recursive: true })
    .filter(file => /\.tsx?$/.test(file) && !/\.(?:d|test|spec)\.tsx?$/.test(file))
    .map(file => file.split(sep).join('/')))
  const graph = new Map()
  for (const file of files) {
    const edges = []
    const text = readFileSync(resolve(folder, file), 'utf8')
    for (const specifier of runtimeImports(file, text)) {
      if (!specifier.startsWith('.')) {
        edges.push(specifier)
        continue
      }
      const stem = posix.join(posix.dirname(file), specifier).replace(/\.js$/, '')
      const target = [stem, stem + '.ts', stem + '.tsx', stem + '/index.ts', stem + '/index.tsx']
        .find(candidate => files.has(candidate))
      edges.push(target ?? stem)
    }
    graph.set(file, edges)
  }
  return graph
}

function assertAcyclic(graph) {
  const done = new Set()
  const visiting = new Set()
  function visit(file) {
    if (done.has(file) || !graph.has(file)) return
    if (visiting.has(file)) {
      const path = [...visiting]
      assert.fail([...path.slice(path.indexOf(file)), file].join(' -> '))
    }
    visiting.add(file)
    for (const next of graph.get(file)) visit(next)
    visiting.delete(file)
    done.add(file)
  }
  for (const file of graph.keys()) visit(file)
}

test('the graph follows side effects and value re-exports, ignoring erased and lazy imports', () => {
  const imports = runtimeImports('a.ts', [
    "import './boot.js'", "import type { A } from './types.js'", "export { type B } from './types.js'",
    "import { type C, d } from './values.js'", "export * from './barrel.js'", "void import('./deferred.js')",
  ].join('\n'))
  assert.deepEqual(imports, ['./boot.js', './values.js', './barrel.js'])
  assert.throws(() => assertAcyclic(new Map([['a', ['b']], ['b', ['c']], ['c', ['a']]])), /a -> b -> c -> a/)
})

for (const directory of ['worker/src', 'packages/knowledge/src', 'admin/src']) {
  test(directory + ' has no static module cycles', () => assertAcyclic(moduleGraph(directory)))
}

test('API services never load routes and the API has no static module cycles', () => {
  const graph = moduleGraph('api/src')
  for (const [file, imports] of graph) {
    if (!file.startsWith('services/')) continue
    for (const target of imports) {
      assert.ok(!target.startsWith('routes/'), file + ' imports ' + target)
      if (/^services\/(?:comms\/contacts\/|voice\/|knowledge-)/.test(file)) {
        assert.ok(target !== 'lib/api.ts' && target !== 'fastify', file + ' imports ' + target)
      }
    }
  }
  assertAcyclic(graph)

  // Follow indirect imports too, including those that leave the directory.
  function independent(domain, from, ...forbidden) {
    const path = (name) => 'services/' + domain + '/' + name
    const seen = new Set()
    function visit(file) {
      if (seen.has(file)) return
      seen.add(file)
      for (const target of graph.get(file) ?? []) visit(target)
    }
    assert.ok(graph.has(path(from)), 'Missing ' + path(from))
    visit(path(from))
    for (const target of forbidden) {
      assert.ok(graph.has(path(target)), 'Missing ' + path(target))
      assert.ok(!seen.has(path(target)), from + ' depends on ' + target)
    }
  }

  independent('comms/contacts', 'read.ts', 'assignment.ts', 'suggestion-actions.ts', 'suggestion-rekey.ts')
  independent('comms/contacts', 'assignment-read.ts', 'assignment.ts', 'suggestion-actions.ts', 'suggestion-rekey.ts')
  independent('comms/contacts', 'suggestion-rekey.ts', 'read.ts', 'suggestion-rows.ts')
  independent('comms/contacts', 'suggestion-rows.ts', 'suggestion-actions.ts')
  independent('voice', 'voice-config.ts', 'voice-session.ts', 'voice-context.ts', 'voice-tools.ts')
  independent('voice', 'voice-session.ts', 'voice-context.ts', 'voice-tools.ts', 'voice-tool-catalog.ts')
  independent('voice', 'voice-context.ts', 'voice-tools.ts', 'voice-session.ts')
  independent('voice', 'voice-tool-catalog.ts', 'voice-tools.ts', 'voice-session.ts', 'voice-context.ts')
  independent('voice', 'voice-tools.ts', 'voice-session.ts', 'voice-context.ts')
})
