import assert from 'node:assert/strict'
import test from 'node:test'

import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DocumentChangedTriggerConfigSchema } from '@nessie/schemas'

import { TriggerTypePicker } from '../src/components/features/triggers/TriggerTypePicker'
import i18n, { initializeLocalization } from '../src/i18n/i18n'
import { buildSubmitPayload, getEditState } from '../src/components/features/triggers/trigger-config'
import {
  canRunTriggerNow,
  getFormTriggerTypeLabel,
  getScheduleSummary,
  getTriggerTypeLabel,
} from '../src/components/features/triggers/trigger-presentation'
import type { AgentTriggerRecord } from '../src/lib/api-client'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

// T1 released `ticket_changed` and T2 `document_changed`, for agents only: the
// picker offers both for an agent target and never for a workflow
// (docs/standards/ticket-work.md → "Nothing is half-exposed"). Both are named
// for what they are, never as a schedule, neither is run by hand, and editing
// either posts its own typed config back — never an event list.

const OFFERED = ['manual', 'scheduled', 'interval', 'webhook', 'event']
const AGENT_ONLY = ['ticket_changed', 'document_changed']

const record = (type: AgentTriggerRecord['type'], config: Record<string, unknown> = {}): AgentTriggerRecord => ({
  config,
  createdAt: new Date(0).toISOString(),
  enabled: true,
  id: `trigger-${type}`,
  status: 'active',
  type,
  updatedAt: new Date(0).toISOString(),
})

test('the picker offers ticket_changed and document_changed for an agent only', () => {
  const workflow = renderToStaticMarkup(<TriggerTypePicker onChange={() => {}} value="manual" />)
  const agent = renderToStaticMarkup(<TriggerTypePicker agentTarget onChange={() => {}} value="manual" />)
  for (const type of OFFERED) {
    assert.match(workflow, new RegExp(`value="${type}"`), `${type} is offered to a workflow`)
    assert.match(agent, new RegExp(`value="${type}"`), `${type} is offered to an agent`)
  }
  for (const type of AGENT_ONLY) {
    assert.doesNotMatch(workflow, new RegExp(type), `a workflow can hold no ${type} trigger`)
    assert.match(agent, new RegExp(`value="${type}"`), `an agent can hold a ${type} trigger`)
  }
  assert.match(agent, /Ticket change/)
  assert.match(agent, /Document change/)
  assert.doesNotMatch(workflow, /Document change|Ticket change/)
})

test('the picker names a schedule in the reader\'s language, as every other option', async () => {
  await initializeLocalization()
  const previous = i18n.language
  try {
    await i18n.changeLanguage('en-GB')
    const english = renderToStaticMarkup(<TriggerTypePicker onChange={() => {}} value="manual" />)
    assert.match(english, /Schedule/)
    assert.match(english, /Runs on a repeating schedule or once at a set time\./)
    await i18n.changeLanguage('cs')
    await i18n.loadNamespaces('triggers')
    const czech = renderToStaticMarkup(<TriggerTypePicker onChange={() => {}} value="manual" />)
    assert.match(czech, /Plán/)
    assert.match(czech, /Běží podle plánu Cron nebo jednou v určený čas\./)
    assert.doesNotMatch(czech, /Schedule|Runs on a repeating schedule/)
    assert.equal(getTriggerTypeLabel(record('manual')), 'Ruční spuštění')
    assert.equal(getTriggerTypeLabel(record('interval')), 'Opakovaný interval')
    assert.equal(getTriggerTypeLabel(record('event')), 'Systémová událost')
    assert.equal(getTriggerTypeLabel(record('ticket_changed')), 'Změna úkolu')
    assert.equal(getTriggerTypeLabel(record('document_changed')), 'Změna dokumentu')
    const recurring = record('scheduled', { cron: '0 9 * * *', timezone: 'UTC' })
    assert.equal(getTriggerTypeLabel(recurring), 'Plán Cron')
    assert.equal(getFormTriggerTypeLabel('scheduled', 'cron'), 'Plán Cron')
    assert.equal(getTriggerTypeLabel(record('scheduled')), 'Jednorázový plán')
    assert.equal(getFormTriggerTypeLabel('scheduled', 'once'), 'Jednorázový plán')
    for (const mode of ['create', 'edit'] as const) {
      const form = { ...getEditState(recurring), name: 'Souhrn', cron: '  ' }
      assert.deepEqual(buildSubmitPayload(form, mode, mode === 'edit' ? recurring : undefined),
        { error: 'Vyberte, kdy se má opakovat.', field: 'cron' })
      const once = buildSubmitPayload({ ...form, scheduleMode: 'once' }, mode,
        mode === 'edit' ? record('scheduled') : undefined)
      assert.deepEqual(once, { error: 'Zvolte datum a čas jednorázového spuštění.', field: 'nextRunAt' })
    }
  } finally {
    await i18n.changeLanguage(previous)
  }
})

test('a ticket or document trigger is named for what it is, never as a schedule, and never run by hand', () => {
  assert.equal(getTriggerTypeLabel(record('ticket_changed')), 'Ticket change')
  assert.equal(getTriggerTypeLabel(record('document_changed')), 'Document change')
  for (const type of AGENT_ONLY) {
    assert.doesNotMatch(getScheduleSummary(record(type as AgentTriggerRecord['type'])), /schedule|One-off/i)
    assert.equal(canRunTriggerNow(record(type as AgentTriggerRecord['type'])), false, `${type} has no Run now`)
  }
  assert.equal(canRunTriggerNow(record('manual')), true)
  assert.equal(canRunTriggerNow({ status: 'paused', type: 'manual' }), false)
})

test('editing a document trigger posts its typed config back, clearing what was taken off', () => {
  const stored = {
    spaceId: '10000000-0000-4000-8000-000000000001',
    folderPageId: '10000000-0000-4000-8000-000000000002',
    pageIds: null,
    labels: ['spec'],
    kinds: ['document'],
    fireOn: 'publish',
    quietSeconds: 240,
    includeAgentEdits: true,
    instructions: { general: 'Review it.' },
  }
  const trigger = record('document_changed', stored)
  const loaded = getEditState(trigger)
  assert.equal(loaded.triggerType, 'document_changed')
  assert.deepEqual(loaded.document, {
    spaceId: stored.spaceId,
    folderPageId: stored.folderPageId,
    pageIds: [],
    labels: ['spec'],
    kinds: ['document'],
    fireOn: 'publish',
    quietSeconds: '240',
    includeAgentEdits: true,
    instructions: 'Review it.',
  }, 'the stored config is read back into the form')

  // The person takes the folder off and changes the window.
  const form = { ...loaded, name: 'Review specs', document: { ...loaded.document!, folderPageId: '', quietSeconds: '60' } }
  const result = buildSubmitPayload(form, 'edit', trigger)
  assert.ok('payload' in result, JSON.stringify(result))
  assert.deepEqual(result.payload.config, {
    spaceId: stored.spaceId,
    folderPageId: null,
    pageIds: null,
    labels: ['spec'],
    kinds: ['document'],
    fireOn: 'publish',
    quietSeconds: 60,
    includeAgentEdits: true,
    instructions: { general: 'Review it.' },
  })
  assert.equal(result.payload.nextRunAt, undefined, 'a document trigger has no schedule')
  // What the update route parses once it has merged the edit over the stored
  // config and dropped every key the edit cleared.
  const merged = Object.fromEntries(Object.entries({ ...stored, ...result.payload.config })
    .filter(([, value]) => value !== null))
  assert.ok(DocumentChangedTriggerConfigSchema.safeParse(merged).success)
})

test('editing a ticket trigger posts its typed config back, never an event list', () => {
  const stored = {
    boardId: '10000000-0000-4000-8000-000000000003',
    pickup: { assignOnPickup: true, columnIds: ['10000000-0000-4000-8000-000000000005'] },
    follow: { includeSourceEvents: false, kinds: ['comment', 'moved'] },
    endOn: [{ category: 'done' }],
    onAssignment: true, typeIds: [],
    instructions: { general: 'Triage it. Comment a plan.' },
  }
  const trigger = record('ticket_changed', stored)
  const form = { ...getEditState(trigger), name: 'Pick up' }
  const result = buildSubmitPayload(form, 'edit', trigger)
  assert.ok('payload' in result, JSON.stringify(result))
  assert.deepEqual(result.payload.config, {
    boardId: stored.boardId,
    pickup: { assignOnPickup: true, columns: [{ id: stored.pickup.columnIds[0] }] },
    follow: stored.follow,
    endOn: [{ category: 'done' }],
    onAssignment: true, typeIds: [],
    instructions: { general: 'Triage it. Comment a plan.' },
  })
  assert.equal(result.payload.nextRunAt, undefined, 'a ticket trigger has no schedule')
})
