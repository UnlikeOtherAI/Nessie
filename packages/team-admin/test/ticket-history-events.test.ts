import type { Prisma } from '@prisma/client'
import assert from 'node:assert/strict'
import test from 'node:test'

import { TICKET_ACTIVITY_KINDS, TICKET_TRIGGER_EVENT_TYPES } from '@nessie/schemas'

import { TICKET_HISTORY_EVENT_TYPES, ticketHistoryDraft, type TicketHistoryDraft } from '../src/ticket-history-events.js'

/**
 * The closed table behind a ticket's history (docs/standards/history-reads.md):
 * each journal row makes one kind of change, every id it names is declared as
 * a link, and a row of any other type is not history. Checked without a
 * database: these are decisions about a row's shape, not about stored data.
 */

const ID = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const AGENT = '33333333-3333-4333-8333-333333333333'
const ADA = '44444444-4444-4444-8444-444444444444'
const SESSION = { kind: 'session' } as const

/** The change a row describes; it must list and must be statable. */
const draftOf = (eventType: string, payload: Prisma.JsonObject): TicketHistoryDraft => {
  const history = ticketHistoryDraft(eventType, payload)
  assert.ok(history !== null, `${eventType} is history`)
  assert.ok(history.draft !== 'unstateable', `${eventType} is statable`)
  return history.draft
}

test('every listed journal type produces history and the payloads reach every change kind', () => {
  const kinds = new Set<string>()
  for (const eventType of TICKET_HISTORY_EVENT_TYPES) {
    kinds.add(draftOf(eventType, { by: ADA, origin: SESSION }).kind)
  }
  const partial = draftOf('repository_feedback', { by: ADA, origin: SESSION, status: 'partial' })
  assert.equal(partial.kind, 'repository_feedback_partial')
  assert.equal(draftOf('repository_feedback', { by: ADA, origin: SESSION }).kind, 'repository_feedback')
  kinds.add(partial.kind)
  assert.deepEqual([...kinds].sort(), [...TICKET_ACTIVITY_KINDS].sort())
})

test("a run's own lifecycle, agent work, research, coding sessions and a move's side effects are not ticket history", () => {
  for (const eventType of [
    'run.timing', 'run.failed', 'run.stages', 'run.checkpointed', 'tool.auto_reviewed',
    'work_started', 'work_paused', 'work_resumed', 'work_ended', 'work_queued',
    'work_start_requested', 'work_start_confirmed', 'dependency_unblocked',
    'research_ready', 'research_resumed', 'research_handoff_superseded',
    'dev_start_admitted', 'dev_start_refused', 'dev_interrupt_pending',
    // The move's own `column_entered` says it; these only re-home what followed it.
    'type_rehomed', 'labels_rehomed', 'fields_rehomed',
    'reminder', 'thread_message', 'quiet', 'session', 'dequeued',
  ]) {
    assert.equal(ticketHistoryDraft(eventType, { by: ADA, origin: SESSION }), null, eventType)
  }
})

test('every event a ticket trigger can act on is decided here, so a new one cannot arrive unconsidered', () => {
  // Work and research wake an agent; they are the ticket's work, which its own reader shows.
  const WORK = ['research_ready', 'work_start_confirmed', 'dependency_unblocked']
  for (const eventType of TICKET_TRIGGER_EVENT_TYPES) {
    assert.ok(WORK.includes(eventType) || TICKET_HISTORY_EVENT_TYPES.includes(eventType),
      `${eventType} is neither history nor work`)
    assert.equal(WORK.includes(eventType), ticketHistoryDraft(eventType, {}) === null, eventType)
  }
})

test('a payload is read leniently: an absent or null side names nothing', () => {
  for (const eventType of TICKET_HISTORY_EVENT_TYPES) {
    // An empty payload lists too: a row an older build wrote is never dropped for its shape.
    draftOf(eventType, {})
  }
  assert.deepEqual(draftOf('type_changed', { by: ADA, origin: SESSION, from: ID, to: null }), {
    kind: 'type_changed', by: ADA, from: { link: { kind: 'type', id: ID } }, to: null, added: [], removed: [], hidden: [],
  })
  const archived = draftOf('column_entered', {
    by: `source:${OTHER}`, origin: { kind: 'source', boardSourceId: OTHER }, fromColumnId: null, toColumnId: null,
  })
  assert.equal(archived.from, null)
  assert.equal(archived.to, null)
  assert.equal(archived.by, `source:${OTHER}`)
})

test('every id a row names is declared as a link the reader must still be able to read', () => {
  const removed = draftOf('attachment_removed', { by: ADA, attachmentId: ID, commentId: OTHER })
  assert.deepEqual(removed.removed, [{ link: { kind: 'file', id: ID } }])
  // Checked, never shown.
  assert.deepEqual(removed.hidden, [{ kind: 'comment', id: OTHER }])

  const moved = draftOf('column_entered', { by: ADA, origin: SESSION, fromColumnId: OTHER, toColumnId: ID })
  assert.deepEqual([moved.from, moved.to], [{ link: { kind: 'column', id: OTHER } }, { link: { kind: 'column', id: ID } }])
  const epic = draftOf('parent_changed', { by: ADA, origin: SESSION, from: null, to: ID })
  assert.deepEqual([epic.from, epic.to], [null, { link: { kind: 'epic', id: ID } }])
  const labels = draftOf('labels_changed', { by: ADA, origin: SESSION, added: [ID], removed: [OTHER, AGENT] })
  assert.deepEqual(labels.added, [{ link: { kind: 'label', id: ID } }])
  assert.deepEqual(labels.removed, [{ link: { kind: 'label', id: OTHER } }, { link: { kind: 'label', id: AGENT } }])
  const files = draftOf('attachment_added', { by: ADA, attachmentIds: [ID, OTHER] })
  assert.deepEqual(files.added, [{ link: { kind: 'file', id: ID } }, { link: { kind: 'file', id: OTHER } }])
  const assigned = draftOf('assigned', { by: ADA, origin: SESSION, assigneeUserId: ID, assigneeAgentId: null })
  assert.deepEqual(assigned.to, { link: { kind: 'user', userId: ID } })
  const unassigned = draftOf('unassigned', { by: ADA, origin: SESSION, assigneeUserId: null, assigneeAgentId: AGENT })
  assert.deepEqual(unassigned.from, { link: { kind: 'agent', agentId: AGENT } })
})

test('an id that is present but is not an id cannot be stated', () => {
  const cases: Array<[string, Prisma.JsonObject]> = [
    ['column_entered', { by: ADA, toColumnId: 'not-an-id' }],
    ['attachment_added', { by: ADA, attachmentIds: 'one file' }],
    ['labels_changed', { by: ADA, added: [ID, 7] }],
    ['comment_added', { by: ADA, commentId: true }],
    ['assigned', { by: ADA, assigneeUserId: 'ada' }],
  ]
  for (const [eventType, payload] of cases) {
    assert.deepEqual(ticketHistoryDraft(eventType, payload), { draft: 'unstateable' }, `${eventType}: ${JSON.stringify(payload)}`)
  }
})

test('values the row recorded are carried as they are, or left out when they are not values', () => {
  const status = draftOf('status_changed', { by: ADA, origin: SESSION, from: 'inbox', to: 'done' })
  assert.deepEqual([status.from, status.to],
    [{ value: { kind: 'status', value: 'inbox' } }, { value: { kind: 'status', value: 'done' } }])
  const unknown = draftOf('priority_changed', { by: ADA, origin: SESSION, from: 'someday', to: 'high' })
  assert.deepEqual([unknown.from, unknown.to], [null, { value: { kind: 'priority', value: 'high' } }])
  const schedule = draftOf('schedule_changed', { by: ADA, origin: SESSION,
    from: { dueDate: null }, to: { dueDate: '2026-12-18T10:00:00.000Z' } })
  assert.deepEqual([schedule.from, schedule.to], [null, { value: { kind: 'date', value: '2026-12-18' } }])
})

test('by names a person, an agent run, a board sync, or nobody', () => {
  const by = (payload: Prisma.JsonObject) => draftOf('detail_edited', payload).by
  assert.equal(by({ by: ADA, origin: SESSION }), ADA)
  assert.equal(by({ by: `agent:${AGENT}`, origin: { kind: 'agent', agentId: AGENT, runId: OTHER } }), `agent:${AGENT}`)
  assert.equal(by({ by: `source:${OTHER}`, origin: { kind: 'source', boardSourceId: OTHER } }), `source:${OTHER}`)
  assert.equal(by({ origin: { kind: 'system' } }), null)
  assert.equal(by({ by: 'Nessie' }), null)
  assert.equal(by({ by: ['ada'] }), null)
})

test('a payload that is not an object is an empty one, and a listed type with no side still lists', () => {
  for (const payload of [null, 'moved', 7, ['x']]) {
    assert.doesNotThrow(() => ticketHistoryDraft('detail_edited', payload))
  }
})
