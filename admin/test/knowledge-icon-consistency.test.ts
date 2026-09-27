import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const knowledgeRoot = fileURLToPath(new URL('../src/components/features/knowledge/', import.meta.url))

const sourceFiles = (directory: string): string[] => readdirSync(directory, { withFileTypes: true })
  .flatMap((entry) => {
    const path = `${directory}/${entry.name}`
    return entry.isDirectory() ? sourceFiles(path)
      : /\.[jt]sx?$/.test(entry.name) ? [path] : []
  })

test('Knowledge uses the shared Lucide outline system on every surface', () => {
  for (const path of sourceFiles(knowledgeRoot)) {
    const source = readFileSync(path, 'utf8')
    assert.doesNotMatch(source, /@fortawesome|FontAwesomeIcon|\bfa[A-Z][A-Za-z]+/, path)
  }

  const icons = readFileSync(`${knowledgeRoot}/knowledge-icons.tsx`, 'utf8')
  assert.match(icons, /size = 16/)
  assert.match(icons, /strokeWidth = 1\.8/)
  assert.match(icons, /export const KNOWLEDGE_ICONS/)

  const views = readFileSync(`${knowledgeRoot}/finder/finder-view.ts`, 'utf8')
  const tree = readFileSync(`${knowledgeRoot}/finder/FinderTreeSidebar.tsx`, 'utf8')
  const roots = readFileSync(`${knowledgeRoot}/finder/FinderRootColumn.tsx`, 'utf8')
  for (const source of [views, tree, roots]) assert.match(source, /KNOWLEDGE_ICONS/)
})
