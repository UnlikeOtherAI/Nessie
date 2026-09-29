import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'

// A `//` comment written between JSX tags is not a comment: React renders it as
// text. Three overlays shipped their "why not the shared Dialog" notes as a
// visible strip under the dialog that way (b5e43bf97). JSX comments are
// `{/* … */}`; this pins that no JSX text line in the admin starts with `//`.

const srcRoot = fileURLToPath(new URL('../src/', import.meta.url))

const tsxFiles = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const path = join(dir, entry.name)
  if (entry.isDirectory()) return tsxFiles(path)
  return entry.isFile() && entry.name.endsWith('.tsx') ? [path] : []
})

const leakedComments = (path: string): string[] => {
  const text = readFileSync(path, 'utf8')
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const found: string[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isJsxText(node)) {
      const { line: first } = source.getLineAndCharacterOfPosition(node.getStart(source))
      node.text.split('\n').forEach((line, index) => {
        if (line.trimStart().startsWith('//')) {
          found.push(`${relative(srcRoot, path)}:${first + index + 1}  ${line.trim().slice(0, 60)}`)
        }
      })
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

test('no admin JSX renders a `//` comment as text', () => {
  const leaks = tsxFiles(srcRoot).flatMap(leakedComments)
  assert.deepEqual(leaks, [], `use {/* … */} for JSX comments:\n${leaks.join('\n')}`)
})
