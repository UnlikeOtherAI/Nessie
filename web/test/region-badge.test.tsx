// The hosting-region badge. The prerendered page cannot know where its reader
// is, so the first render draws nothing; once a region is known the badge
// carries that region's line, its flag and the words behind it.
import assert from 'node:assert/strict'
import test from 'node:test'

import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'

import { englishCopy } from './support/catalogs'

import { hostingRegions } from '../src/home/hosting-regions'
import { RegionBadge, RegionBadgeBody } from '../src/home/region-badge'
import { RegionFlag } from '../src/home/region-flags'

const region = (key: string) => hostingRegions.find((entry) => entry.key === key)!
const body = (key: string) =>
  renderToStaticMarkup(<MemoryRouter><RegionBadgeBody region={region(key)} /></MemoryRouter>)

test('the first render draws no badge, so it matches the prerendered page', () => {
  assert.equal(renderToStaticMarkup(<RegionBadge apiOrigin="https://api.nessie.works" />), '')
})

test('each region shows its own line and points under the shared question', () => {
  const copy = englishCopy('hero').region
  for (const { key } of hostingRegions) {
    const html = body(key)
    assert.ok(html.includes(copy.regions[key].label), key)
    assert.ok(html.includes(copy.title), key)
    assert.equal(html.split('n-region-point').length - 1, copy.regions[key].points.length, key)
    assert.ok(html.includes('aria-expanded="false"'), key)
  }
})

test('only a region with a page behind its claim links to one', () => {
  assert.ok(body('eu').includes('href="/eu"'))
  assert.ok(!body('uk').includes('href='))
  assert.ok(!body('us').includes('href='))
})

test('a flag is drawn for the corner it sits in, not mirrored', () => {
  const flag = (key: 'eu' | 'uk' | 'us', corner: 'left' | 'right') =>
    renderToStaticMarkup(<RegionFlag corner={corner} region={key} />)
  // Three of the twelve stars fall inside the quarter disc.
  assert.equal(flag('eu', 'right').split('<polygon').length - 1, 3)
  // The Union Jack's red diagonal changes side with the half of the flag shown.
  assert.notEqual(flag('uk', 'right'), flag('uk', 'left'))
  // The Stars and Stripes keeps its union at the hoist.
  assert.equal(flag('us', 'right'), flag('us', 'left'))
})
