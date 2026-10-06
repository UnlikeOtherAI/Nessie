import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CATALOGUE_CARD_ACTION_CLASS,
  CATALOGUE_CARD_CLASS,
  CATALOGUE_CARD_LINK_CLASS,
  CATALOGUE_GRID_CLASS,
  catalogueGridColumns,
  catalogueShelfPageSize,
  type CatalogueGridBreakpointMatches,
} from '../src/components/shared/catalogue/catalogue-grid.js'

/**
 * The shelf geometry the App Store and the Agent Store share: one column
 * ladder in two notations, two rows before "Show all", and one card tile.
 */

const breakpoints = (
  overrides: Partial<CatalogueGridBreakpointMatches> = {},
): CatalogueGridBreakpointMatches => ({
  twoColumns: false,
  threeColumns: false,
  fourColumns: false,
  fiveColumns: false,
  ...overrides,
})

test('the column ladder reports the same counts the grid classes actually render', () => {
  assert.equal(catalogueGridColumns(breakpoints()), 1)
  assert.equal(catalogueGridColumns(breakpoints({ twoColumns: true })), 2)
  assert.equal(catalogueGridColumns(breakpoints({ twoColumns: true, threeColumns: true })), 3)
  assert.equal(
    catalogueGridColumns(breakpoints({ twoColumns: true, threeColumns: true, fourColumns: true })),
    4,
  )
  assert.equal(catalogueGridColumns(breakpoints({ fiveColumns: true })), 5)

  // "Show the first two rows" is computed from the layout that rendered, so the
  // two have to change together.
  for (const columns of [1, 2, 3, 4, 5]) {
    assert.ok(CATALOGUE_GRID_CLASS.includes(`grid-cols-${columns}`), `grid-cols-${columns}`)
  }
})

test('a shelf pages after two rows, and a zero-column measurement still shows something', () => {
  assert.equal(catalogueShelfPageSize(4), 8)
  assert.equal(catalogueShelfPageSize(1), 2)
  assert.equal(catalogueShelfPageSize(0), 2)
})

test('the card tile carries no raw colour and its action sits above the stretched link', () => {
  const classes = [CATALOGUE_CARD_CLASS, CATALOGUE_CARD_LINK_CLASS, ...Object.values(CATALOGUE_CARD_ACTION_CLASS)]
  for (const value of classes) {
    assert.equal(/#[0-9a-f]{3,8}\b/i.test(value), false, value)
  }
  // The link is stretched over the tile; the tile must be its positioning context.
  assert.ok(CATALOGUE_CARD_CLASS.split(' ').includes('relative'))
  assert.ok(CATALOGUE_CARD_LINK_CLASS.includes('after:absolute after:inset-0'))
})
