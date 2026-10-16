import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import ts from 'typescript'

const sourceRoot = fileURLToPath(new URL('../src/', import.meta.url))
const moduleFile = (path: string) => [path, `${path}.ts`, `${path}.tsx`, resolve(path, 'index.ts'),
  resolve(path, 'index.tsx')].find((candidate) => existsSync(candidate) && /\.tsx?$/.test(candidate))

test('the first screen has no eager path to the ticket dialog or rich editing modules', () => {
  const entry = resolve(sourceRoot, 'main.tsx')
  const pending = [entry]
  const parents = new Map<string, string | null>([[entry, null]])
  const editing = new Set([
    'components/features/projects/kanban/TaskDialog.tsx',
    'components/shared/markdown-editor/MarkdownEditor.tsx',
    'components/features/knowledge/RichTextEditor.tsx',
  ].map((path) => resolve(sourceRoot, path)))
  while (pending.length) {
    const file = pending.shift()!
    if (editing.has(file)) {
      const chain: string[] = []
      for (let current: string | null = file; current; current = parents.get(current) ?? null) chain.unshift(current)
      assert.fail(`Editing code is eager: ${chain.join(' -> ')}`)
    }
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) continue
      if (!statement.moduleSpecifier || !ts.isStringLiteral(statement.moduleSpecifier)) continue
      if (ts.isImportDeclaration(statement)) {
        if (statement.importClause?.isTypeOnly) continue
        const bindings = statement.importClause?.namedBindings
        if (!statement.importClause?.name && bindings && ts.isNamedImports(bindings)
          && bindings.elements.every((element) => element.isTypeOnly)) continue
      } else if (statement.isTypeOnly) continue
      const specifier = statement.moduleSpecifier.text
      if (!specifier.startsWith('.')) continue
      const imported = moduleFile(resolve(dirname(file), specifier))
      if (!imported || parents.has(imported)) continue
      parents.set(imported, file)
      pending.push(imported)
    }
  }
  assert.ok(parents.size > 100, 'The gate must traverse the real application entry graph')
})
