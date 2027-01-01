import assert from 'node:assert/strict'
import test from 'node:test'
import { sessionCheckNote } from './ticket-session-check.js'

const merged = { review: true, released: true, merged: true, settled: true, importPending: false, state: 'closed' }

test('Review can legitimately follow a merge. A missing receipt needs verification, never automatic closure', () => {
  assert.equal(sessionCheckNote(merged), '')
  assert.equal(sessionCheckNote({ ...merged, importPending: null }), '')
  assert.match(sessionCheckNote({ ...merged, settled: false }), /merged PR/)
  assert.match(sessionCheckNote({ ...merged, importPending: true }), /import receipt/)
  assert.equal(sessionCheckNote({ ...merged, merged: null, importPending: true }), '')
})

test('a moved writer can need a decision even when its PR was already linked', () => {
  const moved = { ...merged, released: false, settled: false, personal: true, movedMerge: true }
  assert.match(sessionCheckNote(moved), /settlementRef/)
  assert.equal(sessionCheckNote({ ...moved, settled: true }), '')
  assert.equal(sessionCheckNote({ ...moved, released: true }), '')
  assert.equal(sessionCheckNote({ ...moved, merged: false }), '')
})

test('flag active review work and waiting sessions, ignoring stale reports from released writers', () => {
  const live = { ...merged, released: false, merged: false, settled: false, state: 'working' }
  assert.match(sessionCheckNote(live), /Review/)
  assert.equal(sessionCheckNote({ ...live, review: false }), '')
  assert.match(sessionCheckNote({ ...live, state: 'waiting' }), /input/)
  assert.equal(sessionCheckNote({ ...live, state: 'waiting', released: true }), '')
})

test('distinguish a lost send, an uncertain move, a human decision and an overdue writer', () => {
  const live = { ...merged, released: false, state: 'idle', merged: false }
  assert.equal(sessionCheckNote(live), '')
  const pending = sessionCheckNote({ ...live, pendingSend: true, stale: true })
  assert.match(pending, /no acceptance receipt/)
  assert.match(pending, /originalIdle, destinationIdle and openBranchPullRequests/)
  assert.match(pending, /Delivery stays unknown. Do not resend/)
  assert.match(sessionCheckNote({ ...live, watched: true }), /destination/)
  assert.match(sessionCheckNote({ ...live, protectedRequest: true }), /privateCardDelivered/)
  assert.match(sessionCheckNote({ ...live, stale: true, overdue: true }), /connectivity/)
  assert.match(sessionCheckNote({ ...live, overdue: true }), /hour/)
  assert.equal(sessionCheckNote({ ...live, released: true, overdue: true, pendingSend: true }), '')
})

test('an owner check takes precedence over a retirement retry for the same session', () => {
  const note = sessionCheckNote({ ...merged, settled: false, archivedUnsettled: true, retirementOwnerCheck: true })
  assert.match(note, /awaits owner confirmation/)
  assert.match(note, /Only after the owner confirms it is settled and archived, use dev_thread_organize/)
})
