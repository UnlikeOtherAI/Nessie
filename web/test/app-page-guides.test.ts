import assert from 'node:assert/strict'
import test from 'node:test'
import { APP_PAGES } from '@nessie/schemas'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { LocaleProvider } from '../src/i18n/locale-context'
import { pages } from '../src/pages/registry'
import './support/catalogs'

// An agent that tells somebody where a page is also quotes the guide about it
// (docs/standards/help-and-navigation.md). Renaming a guide page or a section
// breaks that silently, so every reference is checked against the real pages.
test('every page an agent can name points at a guide section that exists', () => {
  const anchors = new Map<string, Set<string>>()
  const anchorsOf = (slug: string): Set<string> => {
    const known = anchors.get(slug)
    if (known) return known
    const page = pages.find((entry) => entry.path === `/docs/${slug}`)
    assert.ok(page, `/docs/${slug} is not a guide page`)
    const html = renderToStaticMarkup(createElement(
      MemoryRouter, null,
      createElement(LocaleProvider, { code: 'en-gb', children: createElement(page.Component) }),
    ))
    const found = new Set([...html.matchAll(/<h[23][^>]*\bid="([^"]+)"/g)].map((match) => match[1]!))
    anchors.set(slug, found)
    return found
  }
  for (const { path, guide } of APP_PAGES) {
    if (!guide) continue
    const [slug, section] = guide.split('#')
    const sections = anchorsOf(slug!)
    if (section) assert.ok(sections.has(section), `${path} points at ${guide}, which has no such section`)
  }
  assert.ok(anchors.size > 10)
})
