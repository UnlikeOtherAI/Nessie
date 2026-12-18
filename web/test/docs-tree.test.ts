import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import { docsCategoryArt, docsPages, docsTree } from '../src/pages/docs-tree'
import { DOCS_CATEGORIES } from '../src/pages/page'
import { pages } from '../src/pages/registry'
import { englishCopy } from './support/catalogs'

// The header's Docs menu, the sidebar and the docs home draw one tree. A docs
// page without a category would be missing from all three, and a page hung
// under a page that is itself a child would vanish from the menu, which draws
// one level of children.

const docs = pages.filter((page) => page.path.startsWith('/docs/'))

test('every docs page names a category, and appears in the tree exactly once', () => {
  for (const page of docs) assert.ok(page.docsCategory, `${page.path} has no docs category`)
  const listed = docsPages().map((page) => page.path)
  assert.equal(new Set(listed).size, listed.length)
  assert.deepEqual([...listed].sort(), docs.map((page) => page.path).sort())
})

test('a page sits under a top-level page of its own category', () => {
  for (const page of docs.filter((candidate) => candidate.docsParent)) {
    const parent = docs.find((candidate) => candidate.path === page.docsParent)
    assert.ok(parent, `${page.path} sits under ${page.docsParent}, which is not a docs page`)
    assert.equal(parent.docsCategory, page.docsCategory, page.path)
    assert.equal(parent.docsParent, undefined, `${page.path} would be two levels deep`)
  }
  assert.ok(pages.filter((page) => !page.path.startsWith('/docs/')).every((page) => !page.docsCategory))
})

test('the tree follows the category order, and every category has words', () => {
  const order = docsTree().map((branch) => branch.category)
  assert.deepEqual(order, DOCS_CATEGORIES.filter((category) => order.includes(category)))
  for (const category of DOCS_CATEGORIES) {
    const copy = englishCopy('pageMeta').docs.categories[category]
    assert.ok(copy.label && copy.summary, category)
  }
})

test('every category has its scene, in two widths for the docs home and a detail for the menu', () => {
  for (const category of DOCS_CATEGORIES) {
    for (const size of ['large', 'medium', 'detail'] as const) {
      const file = resolve(import.meta.dirname, '../public', docsCategoryArt(category, size).slice(1))
      assert.ok(existsSync(file), `${category} has no ${size} picture at ${file}`)
    }
  }
})
