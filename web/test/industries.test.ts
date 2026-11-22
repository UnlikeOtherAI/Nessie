import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { englishCopy } from './support/catalogs'
import { footerColumns, footerFeature, navItems, suiteBand } from '../src/home/content'
import { industryIcon, industryPath, suiteHref } from '../src/industries'
import { industriesFrom } from '../src/industries/copy'
import { pages } from '../src/pages/registry'

const industries = industriesFrom(englishCopy)

const paths = new Set(pages.map((page) => page.path))
const sitePath = (href: string) => href.split('#')[0] ?? ''
const reachable = (href: string) => {
  const path = sitePath(href)
  return path === '' || path === '/' || paths.has(path)
}
const footerHrefs: string[] = [footerFeature.href, ...footerColumns.flatMap((column) => column.links.map((link) => link.href))]

test('every industry is a wide page of the site with an icon file', () => {
  const ids = new Set<string>()
  for (const industry of industries) {
    assert.ok(!ids.has(industry.id), `duplicate industry ${industry.id}`)
    ids.add(industry.id)
    const page = pages.find((entry) => entry.path === industryPath(industry))
    assert.ok(page, `no page for ${industry.id}`)
    assert.equal(page.wide, true)
    assert.equal(page.group, 'industries')
    assert.equal(page.copy(englishCopy).title, industry.title)
    assert.ok(existsSync(resolve(import.meta.dirname, '..', 'public', industryIcon(industry).slice(1))), `no icon for ${industry.id}`)
    assert.equal(industry.next.length, 3)
    assert.ok(industry.lines.length >= 2)
    for (const line of industry.lines) assert.equal(line.stages.length, 5)
  }
})

test('every suite chip, suite card, menu entry and footer link opens a page that exists', () => {
  for (const key of Object.keys(suiteHref) as (keyof typeof suiteHref)[]) {
    assert.ok(reachable(suiteHref[key]), `${key} → ${suiteHref[key]}`)
  }
  for (const card of suiteBand.cards) assert.ok(reachable(card.href), card.href)
  for (const item of navItems) {
    assert.ok(reachable(item.href), item.href)
    for (const entry of 'items' in item ? item.items : []) assert.ok(reachable(entry.href), entry.href)
  }
  for (const href of footerHrefs) {
    if (!href.startsWith('http')) assert.ok(reachable(href), href)
  }
})

test('the product pages are in the Solutions menu and the footer', () => {
  const solutions = navItems.find((item) => item.menu === 'solutions')
  assert.ok(solutions?.items)
  for (const path of ['/new-business', '/sales', '/crm', '/employees', '/browsers']) {
    assert.ok(paths.has(path), path)
    assert.ok(solutions.items.some((entry) => entry.href === path), `${path} in the Solutions menu`)
    assert.ok(footerHrefs.includes(path), `${path} in the footer`)
  }
})
