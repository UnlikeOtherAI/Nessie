import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { posix, resolve } from 'node:path'
import ts from 'typescript'

/** Static value imports and re-exports between sibling service modules. */
export const serviceDependencies = (domain: string) => {
  const root = resolve(import.meta.dirname, '../../src/services', domain)
  const modules = readdirSync(root).filter((file) => file.endsWith('.ts') && !file.endsWith('.d.ts'))
  const edges = new Map<string, string[]>()
  for (const file of modules) {
    const source = ts.createSourceFile(file, readFileSync(resolve(root, file), 'utf8'), ts.ScriptTarget.Latest)
    const imports: string[] = []
    for (const node of source.statements) {
      if (!ts.isImportDeclaration(node) && !ts.isExportDeclaration(node)) continue
      if (!node.moduleSpecifier || !ts.isStringLiteral(node.moduleSpecifier)) continue
      const name = node.moduleSpecifier.text
      assert.notEqual(name, 'fastify', `${domain}/${file} must leave HTTP to the routes`)
      if (ts.isImportDeclaration(node) ? node.importClause?.isTypeOnly : node.isTypeOnly) continue
      if (!name.startsWith('.')) continue
      const target = posix.normalize(name).replace(/\.js$/, '.ts')
      const path = posix.join('services', domain, target)
      assert.ok(!path.startsWith('routes/') && path !== 'lib/api.ts', `${domain}/${file} imports ${path}`)
      if (modules.includes(target)) imports.push(target)
    }
    edges.set(file, imports)
  }

  // Report the whole path when a new edge closes a cycle.
  const closure = new Map<string, Set<string>>()
  const visit = (file: string, chain: string[]): Set<string> => {
    const known = closure.get(file)
    if (known) return known
    assert.ok(!chain.includes(file), [...chain, file].join(' -> '))
    const reachable = new Set<string>()
    for (const target of edges.get(file)!) {
      reachable.add(target)
      for (const dependency of visit(target, [...chain, file])) reachable.add(dependency)
    }
    closure.set(file, reachable)
    return reachable
  }
  for (const file of modules) visit(file, [])

  return (from: string, ...forbidden: string[]) => {
    const dependencies = closure.get(from)
    assert.ok(dependencies, `Missing module ${domain}/${from}`)
    for (const target of forbidden) {
      assert.ok(!dependencies.has(target), `${from} depends on ${target}`)
    }
  }
}
