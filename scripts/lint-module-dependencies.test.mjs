import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { posix, resolve, sep } from 'node:path'
import test from 'node:test'
import ts from 'typescript'

const root = resolve(import.meta.dirname, '..')

function moduleImports(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest)
  const imports = []
  const add = (specifier, kind) => {
    if (specifier && ts.isStringLiteralLike(specifier)) imports.push({ target: specifier.text, kind })
  }
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const clause = ts.isImportDeclaration(node) ? node.importClause : node
      // With verbatimModuleSyntax, inline type specifiers can leave an empty import.
      add(node.moduleSpecifier, clause?.isTypeOnly ? 'type' : 'static')
      return
    }
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add(node.argument.literal, 'type')
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      add(node.arguments[0], 'dynamic')
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return imports
}

function readModules(directory) {
  const folder = resolve(root, directory)
  const files = new Set(readdirSync(folder, { recursive: true })
    .filter(file => /\.tsx?$/.test(file) && !/\.(?:d|test|spec)\.tsx?$/.test(file))
    .map(file => file.split(sep).join('/')))
  const modules = new Map()
  for (const file of files) {
    const imports = moduleImports(file, readFileSync(resolve(folder, file), 'utf8'))
    modules.set(file, imports.map(entry => {
      if (!entry.target.startsWith('.')) return entry
      const stem = posix.join(posix.dirname(file), entry.target).replace(/\.js$/, '')
      const target = [stem, stem + '.ts', stem + '.tsx', stem + '/index.ts', stem + '/index.tsx']
        .find(candidate => files.has(candidate))
      return { ...entry, target: target ?? stem }
    }))
  }
  return modules
}

function importGraph(modules, include) {
  return new Map([...modules].map(([file, imports]) => [file,
    imports.filter(entry => include(entry.kind)).map(entry => entry.target),
  ]))
}

function assertApiServiceBoundary(file, imports) {
  if (!file.startsWith('services/')) return
  for (const { target, kind } of imports) {
    if (kind !== 'type') assert.ok(!target.startsWith('routes/'), file + ' imports ' + target)
    if (/^services\/(?:comms\/contacts\/|voice\/|knowledge-)/.test(file)) {
      assert.ok(target !== 'fastify' && (kind === 'type' || target !== 'lib/api.ts'), file + ' imports ' + target)
    }
  }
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

test('the graph distinguishes static, dynamic and type-only imports', () => {
  const imports = moduleImports('a.ts', [
    "import './boot.js'", "import type { A } from './types.js'", "export type { B } from './types.js'",
    "import { type C } from './inline-type.js'", "export * from './barrel.js'", "void import(`./deferred.js`)",
  ].join('\n'))
  const modules = new Map([['a.ts', imports]])
  assert.deepEqual(importGraph(modules, kind => kind === 'static').get('a.ts'),
    ['./boot.js', './inline-type.js', './barrel.js'])
  assert.deepEqual(importGraph(modules, kind => kind !== 'type').get('a.ts'),
    ['./boot.js', './inline-type.js', './barrel.js', './deferred.js'])
  assert.throws(() => assertAcyclic(new Map([['a', ['b']], ['b', ['c']], ['c', ['a']]])), /a -> b -> c -> a/)
})

test('API service boundaries include literal dynamic imports and Fastify types', () => {
  const file = 'services/voice/voice-config.ts'
  assert.throws(() => assertApiServiceBoundary(file, moduleImports(file, "import('routes/voice.js')")), /routes\/voice/)
  assert.throws(() => assertApiServiceBoundary(file, moduleImports(file, "import type { FastifyReply } from 'fastify'")), /fastify/)
  assert.throws(() => assertApiServiceBoundary(file, moduleImports(file, "type Reply = import('fastify').FastifyReply")), /fastify/)
})

for (const directory of ['worker/src', 'packages/knowledge/src', 'admin/src']) {
  test(directory + ' has no static module cycles', () =>
    assertAcyclic(importGraph(readModules(directory), kind => kind === 'static')))
}

test('API services never load routes and the API has no static module cycles', () => {
  const modules = readModules('api/src')
  for (const [file, imports] of modules) assertApiServiceBoundary(file, imports)
  assertAcyclic(importGraph(modules, kind => kind === 'static'))

  // Follow indirect imports too, including those that leave the directory.
  const graph = importGraph(modules, kind => kind !== 'type')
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
