import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { WEB_PAGE_BASE_CSS } from '@nessie/knowledge'
import { hostedFontSlug, NEWSLETTER_HOSTED_FONT_FAMILIES } from '@nessie/schemas'
import { WEB_DESIGNER_PROMPT } from '../src/web-designer-prompt.js'
import { WEB_PAGE_CRAFT, WEB_PAGE_TYPE } from '../src/web-page-craft.js'
import { isEmptyWebPage, WEB_PAGE_LARGE, WEB_PAGE_OPENINGS, webPageDraw } from '../src/web-page-draw.js'

const hosted = new Set<string>(NEWSLETTER_HOSTED_FONT_FAMILIES)
const publicFiles = new URL('../../../admin/public/', import.meta.url)

test('every typeface the designer may choose is one Nessie hosts, and those without a bold say so', () => {
  for (const { head, light, text } of WEB_PAGE_TYPE.flatMap(({ pairs }) => pairs)) {
    for (const family of [head, text]) assert.ok(hosted.has(family), family)
    const weights = (family: string) => readFileSync(new URL(`newsletter-fonts/${hostedFontSlug(family)}.css`, publicFiles), 'utf8')
    assert.equal(/font-weight:\s*700/.test(weights(head)), !light, head)
    assert.match(weights(text), /font-weight:\s*700/, text)
  }
})

test('every part the designer is told of is in the shared style', () => {
  const named = new Set(WEB_PAGE_CRAFT.join('\n').matchAll(/class="([^"]+)"/g)
    .flatMap(([, names]) => names!.split(' ')))
  assert.ok(named.size > 20)
  // The colours of these two are the page's own; the shared style says where they apply.
  for (const name of named) assert.match(WEB_PAGE_BASE_CSS, new RegExp(`\\.${name}\\b`), name)
})

test('every picture the designer may name is there', () => {
  const names = [...WEB_DESIGNER_PROMPT.matchAll(/\b([a-z]+\/[a-z]+-\d\.jpg) \(/g)].map(([, name]) => name!)
  assert.ok(names.length > 150)
  for (const name of names) assert.ok(existsSync(new URL(`newsletter-stock/${name}`, publicFiles)), name)
})

test('a page keeps its draw, pages differ in it, and the designer knows every part it can name', () => {
  assert.deepEqual(webPageDraw('one'), webPageDraw('one'))
  const draws = Array.from({ length: 200 }, (_, index) => webPageDraw(`page ${index}`))
  assert.deepEqual(new Set(draws.map(({ opening }) => opening[0])), new Set(WEB_PAGE_OPENINGS))
  assert.deepEqual(new Set(draws.map(({ pairing }) => pairing)), new Set([1, 2, 3]))
  assert.ok(draws.every(({ large, opening }) => new Set(large).size === 3 && new Set(opening).size === 3))
  assert.ok(WEB_PAGE_TYPE.every(({ pairs }) => pairs.length === 3))
  const craft = WEB_PAGE_CRAFT.join('\n')
  for (const name of new Set([...WEB_PAGE_OPENINGS, ...WEB_PAGE_LARGE].flatMap((part) => part.split(' ')))) {
    assert.match(WEB_PAGE_BASE_CSS, new RegExp(`\\.${name}\\b`), name)
    assert.match(craft, new RegExp(`\\b${name}\\b`), name)
  }
  assert.ok(isEmptyWebPage('<html><body class="a">\n</body></html>'))
  assert.ok(!isEmptyWebPage('<html><body><h1>Shop</h1></body></html>'))
})
