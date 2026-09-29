import assert from 'node:assert/strict'
import test from 'node:test'

import {
  initialTreeReveal,
  loadMoreStep,
  SIDEBAR_TREE_LOAD_MORE_STEP,
  SIDEBAR_TREE_MAX_ROWS,
  SIDEBAR_TREE_MIN_ROWS,
  SIDEBAR_TREE_PAGE_SIZE,
  SIDEBAR_TREE_RECENT_MS,
} from '../src/components/features/agents/conversations/sidebar-tree-window'

/**
 * The Channels menu's list of an agent DM's conversations, for a reader who
 * prefers Tree: what it opens with, and what Load more adds
 * (docs/plans/2026-09-29-navigation-style-preference.md).
 */

const NOW = Date.parse('2026-09-29T12:00:00.000Z')
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const at = (msAgo: number): string => new Date(NOW - msAgo).toISOString()

/** A conversation last active `msAgo` before now, created a month before that. */
const active = (msAgo: number) => ({ createdAt: at(msAgo + 30 * DAY), lastActivityAt: at(msAgo) })
const rows = (...agos: number[]) => agos.map(active)

test('the rule is the one the person asked for', () => {
  assert.equal(SIDEBAR_TREE_RECENT_MS, 2 * DAY)
  assert.equal(SIDEBAR_TREE_MIN_ROWS, 3)
  assert.equal(SIDEBAR_TREE_MAX_ROWS, 15)
  assert.equal(SIDEBAR_TREE_LOAD_MORE_STEP, 10)
  // The first page holds the whole opening list: opening a row is one read.
  assert.equal(SIDEBAR_TREE_PAGE_SIZE, SIDEBAR_TREE_MAX_ROWS)
})

test('a quiet week still opens with three rows', () => {
  assert.equal(initialTreeReveal(rows(3 * DAY, 4 * DAY, 5 * DAY, 6 * DAY, 7 * DAY), NOW), 3)
  assert.equal(initialTreeReveal(rows(HOUR, 4 * DAY, 5 * DAY, 6 * DAY), NOW), 3)
})

test('beyond three, only what was said in the last two days counts', () => {
  assert.equal(initialTreeReveal(rows(HOUR, 5 * HOUR, DAY, 44 * HOUR, 3 * DAY, 4 * DAY), NOW), 4)
})

test('a busy two days stop at fifteen', () => {
  const busy = Array.from({ length: 20 }, (_, index) => active((index + 1) * HOUR))
  assert.equal(initialTreeReveal(busy, NOW), 15)
})

test('exactly two days ago is still recent, a moment more is not', () => {
  const list = rows(HOUR, 2 * HOUR, 3 * HOUR, 4 * HOUR, 2 * DAY, 2 * DAY + 1)
  assert.equal(initialTreeReveal(list, NOW), 5)
})

test('a conversation nothing was said in is dated by its creation', () => {
  const silent = (msAgo: number) => ({ createdAt: at(msAgo), lastActivityAt: null })
  const list = [silent(HOUR), silent(2 * HOUR), silent(3 * HOUR), silent(4 * HOUR), silent(30 * DAY)]
  assert.equal(initialTreeReveal(list, NOW), 4)
})

test('a date that cannot be read is not recent', () => {
  const list = [
    active(HOUR), active(2 * HOUR), active(3 * HOUR), active(4 * HOUR),
    { createdAt: 'nonsense', lastActivityAt: 'nonsense' },
  ]
  assert.equal(initialTreeReveal(list, NOW), 4)
  assert.equal(initialTreeReveal([{ createdAt: 'nonsense', lastActivityAt: null }], NOW), 3)
})

test('it is a limit and not a length: two conversations are two rows, from a limit of three', () => {
  assert.equal(initialTreeReveal(rows(HOUR, 2 * HOUR), NOW), 3)
  assert.equal(initialTreeReveal([], NOW), 3)
})

test('Load more shows ten more, and asks for a page only when those ten reach past the rows loaded', () => {
  // Fifteen shown of fifteen loaded, more on the server: ask.
  assert.deepEqual(loadMoreStep({ hasNextPage: true, limit: 15, loaded: 15 }), { fetchNextPage: true, target: 25 })
  // A quiet list showing three of fifteen loaded: thirteen are already here.
  assert.deepEqual(loadMoreStep({ hasNextPage: true, limit: 3, loaded: 15 }), { fetchNextPage: false, target: 13 })
  // Thirteen of fifteen: the next ten reach past what is loaded.
  assert.deepEqual(loadMoreStep({ hasNextPage: true, limit: 13, loaded: 15 }), { fetchNextPage: true, target: 23 })
  // Nothing more on the server: the rest is already loaded, so there is no request.
  assert.deepEqual(loadMoreStep({ hasNextPage: false, limit: 25, loaded: 30 }), { fetchNextPage: false, target: 35 })
})

test('Load more counts from the rows on screen, so a page that never arrived is asked for again at ten more', () => {
  // The first press asked for 25 of 15 loaded and the page failed: the limit
  // stays at 25 while fifteen rows are on screen. The retry is ten more than
  // those fifteen, not ten more than the limit.
  assert.deepEqual(loadMoreStep({ hasNextPage: true, limit: 25, loaded: 15 }), { fetchNextPage: true, target: 25 })
  // Once it has arrived, the limit is what is on screen again.
  assert.deepEqual(loadMoreStep({ hasNextPage: true, limit: 25, loaded: 30 }), { fetchNextPage: true, target: 35 })
})

test('Load more keeps going, ten at a time, for as long as it is pressed', () => {
  let limit = 15
  for (let press = 0; press < 5; press += 1) limit = loadMoreStep({ hasNextPage: true, limit, loaded: limit }).target
  assert.equal(limit, 65)
})
