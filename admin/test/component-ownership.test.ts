import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import ts from 'typescript'

import { scanComponents } from '../vite.component-index'

test('named admin components have a single implementation of each exact render body', () => {
  const printer = ts.createPrinter({ removeComments: true })
  const owners = new Map<string, string>()
  const duplicates: string[] = []
  const root = fileURLToPath(new URL('../src/', import.meta.url))
  const entries = scanComponents(root, ts, undefined, ({ file, name }, body, source) => {
    const code = printer.printNode(ts.EmitHint.Unspecified, body, source)
    const owner = file + '#' + name
    const existing = owners.get(code)
    if (existing) duplicates.push(existing + ' and ' + owner)
    owners.set(code, owner)
  })
  assert.ok(entries.some(({ name }) => name === 'PaginationFooter'))
  assert.ok(entries.some(({ name }) => name === 'CalendarDay'))
  assert.deepEqual(duplicates, [])
})
