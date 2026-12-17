import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { ONGOING_FIRST_ROWS, ongoingShowMore, ongoingWindow }
  from '../src/facades/agents/conversations/ongoing-window'

/** An agent DM's Ongoing section: what it opens with and what "Show more" does. */

const rows = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `c${index}` }))

describe('the Ongoing section', () => {
  it('opens with five rows and offers more when there are more', () => {
    const window = ongoingWindow({ activeThreadId: null, expanded: false, hasNextPage: false, rows: rows(8) })
    assert.equal(window.rows.length, ONGOING_FIRST_ROWS)
    assert.equal(window.hasMore, true)
  })

  it('offers nothing more when five or fewer exist', () => {
    const window = ongoingWindow({ activeThreadId: null, expanded: false, hasNextPage: false, rows: rows(5) })
    assert.deepEqual(window.rows.map((row) => row.id), ['c0', 'c1', 'c2', 'c3', 'c4'])
    assert.equal(window.hasMore, false)
  })

  it('offers more when the server has another page, even with five loaded', () => {
    assert.equal(ongoingWindow({ activeThreadId: null, expanded: false, hasNextPage: true, rows: rows(5) }).hasMore,
      true)
  })

  it('never hides the conversation on screen behind "Show more"', () => {
    const window = ongoingWindow({ activeThreadId: 'c7', expanded: false, hasNextPage: false, rows: rows(10) })
    assert.equal(window.rows.at(-1)?.id, 'c7')
    assert.equal(window.hasMore, true)
  })

  it('shows every loaded row once opened, and more only while the server has a page', () => {
    assert.equal(ongoingWindow({ activeThreadId: null, expanded: true, hasNextPage: false, rows: rows(12) }).rows.length,
      12)
    assert.equal(ongoingWindow({ activeThreadId: null, expanded: true, hasNextPage: false, rows: rows(12) }).hasMore,
      false)
    assert.equal(ongoingWindow({ activeThreadId: null, expanded: true, hasNextPage: true, rows: rows(15) }).hasMore,
      true)
  })
})

describe('a press of "Show more" in Ongoing', () => {
  it('opens the section without a read while loaded rows are still hidden', () => {
    assert.deepEqual(ongoingShowMore({ expanded: false, hasNextPage: true, loaded: 15, shown: 5 }),
      { expanded: true, fetchNextPage: false })
  })

  it('reads the next page when every loaded row is already shown', () => {
    assert.deepEqual(ongoingShowMore({ expanded: false, hasNextPage: true, loaded: 5, shown: 5 }),
      { expanded: true, fetchNextPage: true })
    assert.deepEqual(ongoingShowMore({ expanded: true, hasNextPage: true, loaded: 15, shown: 15 }),
      { expanded: true, fetchNextPage: true })
  })

  it('never reads past the last page', () => {
    assert.equal(ongoingShowMore({ expanded: true, hasNextPage: false, loaded: 15, shown: 15 }).fetchNextPage, false)
  })
})
