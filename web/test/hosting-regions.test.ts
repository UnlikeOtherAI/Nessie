// Which hosting region a visitor is told about. The API answers with a country
// and whether it is in the EU; these hold the three regions apart and keep
// everybody else out of all of them.
import assert from 'node:assert/strict'
import test from 'node:test'

import { englishCopy } from './support/catalogs'

import { hostingRegionFor, hostingRegions } from '../src/home/hosting-regions'

const keyFor = (country: string | null, region: 'eu' | 'world') => hostingRegionFor({ country, region })?.key ?? null

test('a visitor in the EU is told about the EU, whichever member state they are in', () => {
  assert.equal(keyFor('CZ', 'eu'), 'eu')
  assert.equal(keyFor('IE', 'eu'), 'eu')
  // The API can know the region without the country; the region is enough.
  assert.equal(keyFor(null, 'eu'), 'eu')
})

test('the United Kingdom and the United States each have their own region', () => {
  assert.equal(keyFor('GB', 'world'), 'uk')
  assert.equal(keyFor('US', 'world'), 'us')
})

test('a visitor no region serves is told nothing', () => {
  assert.equal(keyFor('JP', 'world'), null)
  assert.equal(keyFor('CH', 'world'), null)
  // The Crown Dependencies are not the United Kingdom.
  assert.equal(keyFor('JE', 'world'), null)
  assert.equal(keyFor(null, 'world'), null)
})

test('every region has its words, and only the EU claims the third point', () => {
  const { regions } = englishCopy('hero').region
  assert.deepEqual(hostingRegions.map((region) => region.key).sort(), Object.keys(regions).sort())
  assert.equal(regions.eu.points.length, 3)
  assert.equal(regions.uk.points.length, 2)
  assert.equal(regions.us.points.length, 2)
})
