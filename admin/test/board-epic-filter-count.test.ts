import assert from 'node:assert/strict'
import test from 'node:test'

import { epicGroupCountSummary } from '../src/components/features/projects/kanban/kanban-groups.js'
import { catalogs } from './support/catalogs.js'

test('filtered epic with hidden children never reports 0 tickets inside or a drop-here prompt', () => {
  assert.deepEqual(
    epicGroupCountSummary({
      filtered: true,
      totalChildren: 1,
      visibleAcrossBoard: 0,
      visibleCount: 0,
    }),
    { kind: 'hiddenByFilter', hidden: 1, showDropHint: false },
  )

  assert.deepEqual(
    epicGroupCountSummary({
      filtered: true,
      totalChildren: 3,
      visibleAcrossBoard: 1,
      visibleCount: 1,
    }),
    { kind: 'matchingAndHidden', visible: 1, hidden: 2, showDropHint: false },
  )
})

test('unfiltered epic preserves column count and never contradicts a non-zero progress total', () => {
  assert.deepEqual(
    epicGroupCountSummary({
      filtered: false,
      totalChildren: 2,
      visibleAcrossBoard: 2,
      visibleCount: 1,
    }),
    { kind: 'tickets', count: 1, showDropHint: false },
  )

  assert.deepEqual(
    epicGroupCountSummary({
      filtered: false,
      totalChildren: 1,
      visibleAcrossBoard: 0,
      visibleCount: 0,
    }),
    { kind: 'tickets', count: 1, showDropHint: false },
  )

  assert.deepEqual(
    epicGroupCountSummary({
      filtered: false,
      totalChildren: 0,
      visibleAcrossBoard: 0,
      visibleCount: 0,
    }),
    { kind: 'tickets', count: 0, showDropHint: true },
  )
})

test('every supported locale translates filtered epic child count copy and plural forms', () => {
  const keys = [
    'hiddenByFilter',
    'hiddenByFilter_one',
    'hiddenByFilter_other',
    'hiddenByFilter_few',
    'hiddenByFilter_many',
    'matchingTicketCount',
    'matchingTicketCount_one',
    'matchingTicketCount_other',
    'matchingTicketCount_few',
    'matchingTicketCount_many',
  ] as const

  for (const [locale, catalog] of Object.entries(catalogs)) {
    const grouping = catalog.projects.ticketGrouping as Record<string, unknown>
    for (const key of keys) {
      const value = grouping[key]
      assert.equal(typeof value, 'string', `${locale} projects.ticketGrouping.${key} exists`)
      assert.ok((value as string).includes('{{count}}'), `${locale} projects.ticketGrouping.${key} interpolates count`)
    }
  }
})
