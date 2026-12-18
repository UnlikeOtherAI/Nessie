import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { englishCopy } from './support/catalogs'
import { footerColumns, footerFeature, navItems, solutionAreas, suiteBand } from '../src/home/content'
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
  for (const card of suiteBand.cards) {
    assert.ok(reachable(card.href), card.href)
    for (const link of card.links) assert.ok(reachable(link.href), link.href)
  }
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
  for (const path of [
    '/new-business', '/sales', '/crm', '/employees', '/browsers', '/marketing', '/communication', '/support',
  ]) {
    assert.ok(paths.has(path), path)
    assert.ok(solutions.items.some((entry) => entry.href === path), `${path} in the Solutions menu`)
    assert.ok(footerHrefs.includes(path), `${path} in the footer`)
  }
})

test('the site is organised into five areas, each led by its own page', () => {
  assert.deepEqual(
    solutionAreas.map((area) => [area.key, area.items[0].href]),
    [
      ['sales', '/new-business'],
      ['development', '/software-factory'],
      ['marketing', '/marketing'],
      ['communication', '/communication'],
      ['support', '/support'],
    ],
  )
  // A page belongs to one area, and every area page is a Solutions page with a menu label.
  const placed = solutionAreas.flatMap((area) => area.items.map((item) => item.href))
  assert.equal(new Set(placed).size, placed.length)
  const labels: Record<string, { label: string }> = englishCopy('common').nav.solutions.items
  for (const area of solutionAreas) {
    assert.ok(englishCopy('common').nav.solutions.areas[area.key].summary)
    for (const item of area.items) {
      assert.equal(pages.find((page) => page.path === item.href)?.group, 'solutions', item.href)
      assert.ok(labels[item.key]?.label, item.key)
    }
  }
  // The homepage band shows the same five, in the same order.
  assert.deepEqual(suiteBand.cards.map((card) => card.key), solutionAreas.map((area) => area.key))
})
