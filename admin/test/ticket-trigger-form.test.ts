import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { StandingPolicyBindRefusalReasonSchema, TicketChangedTriggerConfigSchema } from '@nessie/schemas'

import {
  buildTicketConfig,
  columnEndsWork,
  getDefaultTicketState,
  groupTicketRefusals,
  isTicketTargetChannel,
  ticketStateFromConfig,
} from '../src/components/features/triggers/ticket-trigger-form'
import {
  ticketDeliveryLine,
  ticketWorkQuestionLine,
  ticketWorkReminderLine,
  ticketWorkStateLine,
} from '../src/components/features/ticket-work/ticket-work-presentation'
import { getTicketTriggerSummary } from '../src/components/features/triggers/trigger-presentation'
import type { ChannelRecord } from '../src/lib/api-client'

// The Triggers editor's ticket_changed half (docs/standards/ticket-work.md):
// what it posts is the typed config the server parses, a refusal lands on the
// field it names, and only a public project channel is offered.

const BOARD = '10000000-0000-4000-8000-000000000003'
const DOING = '10000000-0000-4000-8000-000000000005'

test('what the editor posts is the typed config the server accepts', () => {
  const state = {
    ...getDefaultTicketState({ boardId: BOARD, pickupColumnIds: [DOING] }),
    instructions: { ...getDefaultTicketState().instructions, general: 'Triage it.' },
  }
  const built = buildTicketConfig(state)
  assert.ok('config' in built, JSON.stringify(built))
  const parsed = TicketChangedTriggerConfigSchema.safeParse(built.config)
  assert.ok(parsed.success, JSON.stringify(parsed.error?.issues))
  assert.deepEqual(parsed.data.pickup, { assignOnPickup: true, columns: [{ id: DOING }] })
  assert.deepEqual(parsed.data.instructions, { general: 'Triage it.' })
  assert.deepEqual(parsed.data.endOn, [{ category: 'done' }])

  // No start-work column: a follow-only trigger, posted as such.
  const followOnly = buildTicketConfig({ ...state, pickupColumnIds: [] })
  assert.ok('config' in followOnly)
  assert.equal(followOnly.config.pickup, null)
})

test('the editor refuses the two things it can see itself, on their fields', () => {
  assert.deepEqual(buildTicketConfig(getDefaultTicketState()), {
    error: 'Choose the board whose tickets this trigger works.', field: 'boardId',
  })
  const noInstructions = buildTicketConfig(getDefaultTicketState({ boardId: BOARD }))
  assert.ok('error' in noInstructions)
  assert.equal(noInstructions.field, 'instructions')

})

test('a server refusal lands on the field its path names', () => {
  const grouped = groupTicketRefusals({
    refusals: [
      { path: 'pickup.columns[0]', reason: 'column "In progress" is already a start-work column of "Pick up".' },
      { path: 'targetChannelId', reason: '#leads is protected.' },
      { path: 'somethingElse', reason: 'unknown' },
    ],
  })
  assert.deepEqual(grouped.fields, {
    pickup: 'column "In progress" is already a start-work column of "Pick up".',
    targetChannelId: '#leads is protected.',
  })
  assert.deepEqual(grouped.rest, ['somethingElse: unknown'])
  assert.deepEqual(groupTicketRefusals(null), { fields: {}, rest: [] })
})

test('a column that ends the work cannot start it', () => {
  const state = getDefaultTicketState()
  assert.equal(columnEndsWork(state, { category: 'done', id: 'd' }), true)
  assert.equal(columnEndsWork(state, { category: 'in_progress', id: DOING }), false)
  assert.equal(columnEndsWork({ ...state, endOnColumnIds: [DOING] }, { category: 'in_progress', id: DOING }), true)
})

test('only a live, ordinary, public project channel may carry ticket work', () => {
  const channel = (extra: Partial<ChannelRecord>) => ({
    archivedAt: null, id: 'c', label: 'eng', scope: 'project', type: 'standard', visibility: 'public', ...extra,
  }) as ChannelRecord
  assert.equal(isTicketTargetChannel(channel({})), true)
  for (const refused of [
    { visibility: 'protected' as const },
    { type: 'dm' as const },
    { systemChannelType: 'personal_assistant' as const },
    { isGroupDm: true },
    { scope: 'standalone' as const },
    { archivedAt: new Date(0).toISOString() },
  ]) {
    assert.equal(isTicketTargetChannel(channel(refused)), false, JSON.stringify(refused))
  }
})

test('a ticket delivery and a stopped record say why, in words', () => {
  assert.match(
    ticketDeliveryLine({
      eventType: 'column_entered', originKind: 'agent', outcome: 'skipped', skipReason: 'agent_origin',
      taskEventId: '10000000-0000-4000-8000-000000000011', taskId: '10000000-0000-4000-8000-000000000012',
    }) ?? '',
    /Moved by an agent, so work did not start\. A person who can edit the board can start it\./,
  )
  assert.equal(
    ticketDeliveryLine({
      eventType: 'comment_added', originKind: 'session', outcome: 'follow', wakeReason: 'ticket_commented',
      taskEventId: '10000000-0000-4000-8000-000000000011', taskId: '10000000-0000-4000-8000-000000000012',
      workId: '10000000-0000-4000-8000-000000000013',
    }),
    'Woke the agent: a comment.',
  )
  assert.equal(ticketDeliveryLine({ prompt: 'webhook payload' }), null, 'any other trigger keeps its raw payload')
  // A run the standing-policy binder bound no machine to, one plain sentence per reason, none naming a machine.
  for (const reason of StandingPolicyBindRefusalReasonSchema.options) {
    const line = ticketDeliveryLine({
      kind: 'standing_policy_refused', reason, runId: '10000000-0000-4000-8000-000000000014',
      taskId: '10000000-0000-4000-8000-000000000012', workId: '10000000-0000-4000-8000-000000000013',
    })
    assert.match(line ?? '', /^Ran without a machine: [a-z].+\.$/, reason)
  }
  assert.equal(
    ticketDeliveryLine({
      kind: 'standing_policy_refused', reason: 'machine_unavailable', runId: '10000000-0000-4000-8000-000000000014',
      taskId: '10000000-0000-4000-8000-000000000012', workId: '10000000-0000-4000-8000-000000000013',
    }),
    'Ran without a machine: the machine was offline or no longer offers coding tools.',
  )
  assert.match(
    ticketWorkStateLine({
      agent: { id: 'a', name: 'CTO' }, endedAt: new Date().toISOString(), id: 'w', lastWakeAt: null,
      lastWakeReason: null, startedAt: new Date().toISOString(), startedByName: null, stateReason: 'limit_wakes',
      status: 'failed', thread: null, triggerId: null, wakeCount: 30, wakeLimit: 30,
    } as never) ?? '',
    /^Stopped: 30 wakes used\. Move the ticket out of and back into a start-work column to continue\.$/,
  )
})

test('assignment and type filters round-trip while retired machine and wake controls never post', () => {
  const typeId = '10000000-0000-4000-8000-000000000009'
  const state = ticketStateFromConfig({
    boardId: BOARD, pickup: null, onAssignment: true, typeIds: [typeId],
    instructions: { general: 'Přečti zadání. Když je PC offline, zkus další; pak se ozvi za 30 minut.' },
  })
  const built = buildTicketConfig(state)
  assert.ok('config' in built)
  const parsed = TicketChangedTriggerConfigSchema.parse(built.config)
  assert.equal(parsed.onAssignment, true)
  assert.deepEqual(parsed.typeIds, [typeId])
  assert.deepEqual(parsed.instructions, state.instructions)
  assert.deepEqual(Object.keys(parsed).sort(),
    ['boardId', 'endOn', 'follow', 'instructions', 'onAssignment', 'pickup', 'typeIds'])
  assert.equal(columnEndsWork(state, { category: 'todo', id: 'todo' }), false)
})

test('the chip says when the agent checks back, and what it waits on', () => {
  const record = {
    agent: { id: 'a', name: 'CTO' }, endedAt: null, id: 'w', lastWakeAt: null, lastWakeReason: null,
    startedAt: new Date().toISOString(), startedByName: null, stateReason: null, status: 'active', thread: null,
    triggerId: null, wakeCount: 3, wakeLimit: 30, pendingReminder: null, awaitingAnswerAt: null,
  }
  assert.equal(ticketWorkReminderLine(record as never), null)
  assert.equal(ticketWorkQuestionLine(record as never), null)
  const due = new Date()
  due.setHours(14, 35, 0, 0)
  const line = ticketWorkReminderLine({
    ...record, pendingReminder: { id: 'r', dueAt: due.toISOString(), note: 'waiting for CI' },
  } as never)
  // Today's time as this viewer's locale writes it.
  const at = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(due)
  assert.equal(line, `Checking back at ${at} — waiting for CI`)
  assert.equal(
    ticketWorkQuestionLine({ ...record, awaitingAnswerAt: due.toISOString() } as never),
    `Waiting for an answer on the ticket since ${at}`,
  )
})

test('combined storage reopens with both conditions and renders the admission refusal', () => {
  const state = ticketStateFromConfig({ boardId: BOARD, admission: 'assignment_and_column', onAssignment: false,
    pickup: null, combinedColumnIds: [DOING], instructions: { general: 'Check this.' } })
  assert.equal(state.onAssignment, true)
  assert.deepEqual(state.pickupColumnIds, [DOING])
  assert.equal(state.assignOnPickup, false)
  const result = groupTicketRefusals({ refusals: [
    { path: 'admission', code: 'assignmentConflict', reason: 'Internal' },
    { path: 'boardId', code: 'nativeOnly', reason: 'Internal' },
    { path: 'typeIds', code: 'noEpicTypes', reason: 'Internal' },
  ] })
  assert.deepEqual(result.fields, { admission: 'Another assignment rule covers these ticket types. Choose different types.',
    boardId: 'Choose a native board for this start rule.', typeIds: 'Choose ticket types other than epics.' })
})

test('the trigger list names the required start condition for guarded rules', () => {
  const base = { boardId: BOARD, onAssignment: false, pickup: null }
  assert.equal(getTicketTriggerSummary({ ...base, admission: 'manual' }), 'Only when I confirm Run now')
  assert.equal(getTicketTriggerSummary({ ...base, admission: 'assignment_and_column', combinedColumnIds: [DOING] }),
    'Assignment and column entry')
})

test('German ticket setup uses the same formal address for conflicts, guidance and retry', () => {
  const { ticket } = JSON.parse(readFileSync(new URL('../src/i18n/locales/de/triggers.json', import.meta.url), 'utf8'))
  for (const key of ['assignmentConflict', 'manualConflict', 'nativeOnly', 'noEpicTypes', 'bothHint', 'reviewAgain']) {
    assert.match(ticket[key], /\bSie\b/, key)
  }
})

test('the German setup guide names the actual Run now button', () => {
  const ui = readFileSync(new URL('../src/i18n/locales/de/triggers.json', import.meta.url), 'utf8')
  const guide = readFileSync(new URL('../../web/src/i18n/locales/de/developmentGuide.json', import.meta.url), 'utf8')
  assert.ok(guide.includes(`<strong>${JSON.parse(ui).detail.runNow}</strong>`))
})
