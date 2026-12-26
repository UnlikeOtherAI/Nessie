import assert from 'node:assert/strict'
import test from 'node:test'

import { ticketStallOf, ticketStallSentence, type TicketStallFacts } from '../src/ticket-stalls.js'

// The rules of docs/standards/ticket-stalls.md, one ticket at a time. The
// queries that gather the facts are covered on Postgres by
// `worker/test/db/ticket-stalls.test.ts`.

const NOW = new Date('2026-12-22T12:00:00.000Z')
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000)
const HOUR = 60
const DAY = 24 * HOUR

type Work = NonNullable<TicketStallFacts['work']>
const work = (over: Partial<Work> = {}): Work => ({
  awaitingAnswerAt: null, failing: null, merged: false, planned: false, status: 'active', ...over,
})
const facts = (over: Partial<TicketStallFacts> = {}): TicketStallFacts => ({
  assignedToAgent: false, assignedToPerson: false, lastActivityAt: ago(5), openDependencies: 0, running: false,
  waitingSince: null, work: null, ...over,
})
const reason = (over: Partial<TicketStallFacts>) => ticketStallOf(facts(over), NOW)?.reason ?? null

test('work that is running, planned or recent is moving', () => {
  assert.equal(reason({ running: true, lastActivityAt: ago(10 * DAY), work: work() }), null)
  assert.equal(reason({ lastActivityAt: ago(2 * DAY), work: work({ merged: true, planned: true }) }), null)
  assert.equal(reason({ lastActivityAt: ago(HOUR - 1), work: work() }), null)
  assert.equal(reason({ lastActivityAt: ago(HOUR - 1), assignedToAgent: true }), null)
})

test('an agent that keeps putting its ticket off is listed after days', () => {
  assert.equal(reason({ lastActivityAt: ago(3 * DAY), work: work({ planned: true }) }), 'quiet')
})

test('agent work with nothing running or planned is idle after an hour, and merged when its pull request is', () => {
  assert.equal(reason({ lastActivityAt: ago(HOUR), work: work() }), 'idle')
  assert.equal(reason({ lastActivityAt: ago(HOUR), work: work({ merged: true }) }), 'merged')
  assert.equal(reason({ lastActivityAt: ago(HOUR), work: work({ merged: true, status: 'done' }) }), 'merged')
})

test('an unanswered question outranks everything, at once, and says since when', () => {
  assert.deepEqual(ticketStallOf(facts({ waitingSince: ago(2), running: true, work: work() }), NOW),
    { reason: 'waiting_person', since: ago(2) })
  assert.deepEqual(ticketStallOf(facts({ work: work({ awaitingAnswerAt: ago(90), planned: true }) }), NOW),
    { reason: 'waiting_person', since: ago(90) })
  // A question of work that has since ended waits for nobody.
  assert.equal(reason({ lastActivityAt: ago(5), work: work({ awaitingAnswerAt: ago(90), status: 'cancelled' }) }), null)
})

test('an agent that cannot run is said at once, whatever it had planned or left working', () => {
  const failing = { noModel: false, since: ago(3) }
  assert.deepEqual(ticketStallOf(facts({ running: true, work: work({ failing, planned: true }) }), NOW),
    { reason: 'failing', since: ago(3) })
  assert.equal(reason({ work: work({ failing: { ...failing, noModel: true } }) }), 'model_unavailable')
  // A person who was asked can answer now, and work that ended has no agent to wait for.
  assert.equal(reason({ waitingSince: ago(1), work: work({ failing }) }), 'waiting_person')
  assert.equal(reason({ work: work({ failing, status: 'cancelled' }) }), null)
})

test('a ticket that waits for a computer or another ticket says which', () => {
  assert.equal(reason({ work: work({ status: 'waiting_machine' }) }), 'waiting_machine')
  assert.equal(reason({ work: work({ status: 'queued' }) }), 'waiting_machine')
  assert.equal(reason({ openDependencies: 1, assignedToPerson: true }), 'blocked')
  assert.equal(reason({ openDependencies: 1, running: true, work: work() }), null)
})

test('stopped work counts only while nobody took the ticket over', () => {
  assert.equal(reason({ work: work({ status: 'parked' }) }), 'stopped')
  assert.equal(reason({ lastActivityAt: ago(HOUR), work: work({ status: 'failed' }) }), 'stopped')
  assert.equal(reason({ lastActivityAt: ago(2 * DAY), assignedToPerson: true, work: work({ status: 'failed' }) }), null)
  assert.equal(reason({ lastActivityAt: ago(HOUR), assignedToAgent: true }), 'not_started')
})

test('a person’s ticket is quiet only after days of nothing', () => {
  assert.equal(reason({ lastActivityAt: ago(3 * DAY - 1), assignedToPerson: true }), null)
  assert.equal(reason({ lastActivityAt: ago(3 * DAY), assignedToPerson: true }), 'quiet')
  assert.equal(reason({ lastActivityAt: ago(3 * DAY) }), 'quiet')
})

test('the sentence an agent reads names the fact and when it began', () => {
  assert.equal(ticketStallSentence({ reason: 'idle', since: ago(90) }),
    'its agent’s work is open, but nothing is moving it (since 2026-12-22 10:30 UTC)')
})
