import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'

import { LocaleProvider } from '../src/i18n/locale-context'
import { localizePath } from '../src/i18n/paths'
import { docsPages } from '../src/pages/docs-tree'
import { movedSections } from '../src/pages/moved-pages'
import { movedSectionTarget } from '../src/pages/moved-sections'
import { pages } from '../src/pages/registry'
import './support/catalogs'

// A guide sends its reader on to other guides, often to one section. A link
// whose page or section was renamed still opens something, at the top of the
// wrong text, so nobody reports it. Every link is checked against the pages
// as they are drawn.

const markup = new Map(docsPages().map((page) => [page.path, renderToStaticMarkup(createElement(
  MemoryRouter, null,
  createElement(LocaleProvider, { code: 'en-gb', children: createElement(page.Component) }),
))]))

const anchors = new Map([...markup].map(([path, html]) =>
  [path, new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]!))]))

const known = new Set(['/', ...pages.map((page) => page.path)])

test('every docs page draws sections with ids of its own', () => {
  for (const [path, html] of markup) {
    const ids = [...html.matchAll(/<h[23][^>]*\bid="([^"]+)"/g)].map((match) => match[1]!)
    assert.ok(ids.length > 0, `${path} has no section a link could land on`)
    assert.equal(new Set(ids).size, ids.length, `${path} repeats a section id`)
  }
})

// A catalog sentence marks emphasis and code with tags. A page that prints the
// sentence without reading them shows the reader the tags themselves.
test('no docs page shows a catalog tag as text', () => {
  const shown: string[] = []
  for (const [path, html] of markup) {
    const prose = html.replace(/<(code|pre)\b[\s\S]*?<\/\1>/g, '')
    const tag = prose.match(/&lt;\/?(?:strong|em|code|b)&gt;/)
    if (tag) shown.push(`${path} shows ${tag[0]}`)
  }
  assert.deepEqual(shown, [])
})

test('every link on a docs page goes to a page that exists, and to a section that is on it', () => {
  const broken: string[] = []
  for (const [path, html] of markup) {
    for (const [, href] of html.matchAll(/href="(\/[^"]*)"/g)) {
      const [target = '', section] = href!.replaceAll('&amp;', '&').split('#')
      const page = target.split('?')[0]!
      if (page.startsWith('/media/')) continue
      if (!known.has(page)) broken.push(`${path} links to ${page}, which is not a page`)
      else if (section && anchors.has(page) && !anchors.get(page)!.has(section)) {
        broken.push(`${path} links to ${page}#${section}, which has no such section`)
      }
    }
  }
  assert.deepEqual(broken, [])
})

test('a section that moved is gone from its old page and forwards to a section that exists', () => {
  for (const { from, to } of movedSections) {
    const [fromPage = '', fromSection = ''] = from.split('#')
    const [toPage = '', toSection] = to.split('#')
    assert.ok(anchors.has(fromPage), `${from} is not on a docs page`)
    assert.ok(!anchors.get(fromPage)!.has(fromSection), `${from} is still a section, so its forward would hide it`)
    assert.ok(anchors.has(toPage), `${from} forwards to ${toPage}, which is not a docs page`)
    if (toSection) assert.ok(anchors.get(toPage)!.has(toSection), `${from} forwards to ${to}, which has no such section`)
  }
})

test('an old section link forwards in the reader’s language, and nothing else does', () => {
  assert.equal(movedSectionTarget('/docs/clients', '#team-finance', 'en-gb'), '/docs/finance')
  assert.equal(movedSectionTarget('/docs/clients/', '#finance-accounts', 'en-gb'), '/docs/finance-cash#accounts')
  assert.equal(movedSectionTarget('/docs/clients', '#tasks', 'en-gb'), null)
  assert.equal(movedSectionTarget('/docs/clients', '', 'en-gb'), null)
  assert.equal(movedSectionTarget('/docs/crm', '#team-finance', 'en-gb'), null)
  const german = movedSectionTarget(encodeURI(localizePath('/docs/clients', 'de')), '#team-finance', 'de')
  assert.equal(german, localizePath('/docs/finance', 'de'), 'the German address forwards within German')
})
