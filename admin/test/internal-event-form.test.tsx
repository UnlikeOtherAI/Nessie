import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test, { type TestContext } from 'node:test'

import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  FINANCE_RESEARCH_REQUESTED_EVENT as FINANCE,
  INTERNAL_EVENTS,
  internalEventConfigArm,
  registerInternalEventFixture,
  unregisterInternalEventFixture,
} from '@nessie/schemas'

import { FinanceResearchForm } from '../e2e/agent-triggers/internal-events'
import { EventTriggerFields } from '../src/components/features/triggers/EventTriggerFields'
import {
  getDefaultInternalEventState,
  groupInternalEventRefusals,
  internalEventChannelRule,
  internalEventStateFromConfig,
} from '../src/components/features/triggers/internal-event-form'
import {
  buildSubmitPayload,
  getDefaultCreateState,
  getEditState,
  type TriggerFormState,
} from '../src/components/features/triggers/trigger-config'
import i18n, { initializeLocalization } from '../src/i18n/i18n.js'
import type { AgentTriggerRecord } from '../src/lib/api-client'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

// The Triggers editor's event picker (docs/standards/internal-events.md →
// "The admin"): the catalogue by label under "What happens", each event's own
// form, "Another event (advanced)" for today's names, exactly the arm the
// server parses posted, and a refusal on the field its path names. The finance
// example is registered around each test only — every admin suite shares one
// process — as the preview fixture registers it.

await initializeLocalization()

const withFinance = (t: TestContext): void => {
  registerInternalEventFixture(FINANCE, { form: FinanceResearchForm })
  t.after(() => unregisterInternalEventFixture(FINANCE))
}

const INSTRUCTIONS = { general: 'Research the question and cite every source.' }

const eventForm = (overrides: Partial<TriggerFormState> = {}): TriggerFormState => ({
  ...getDefaultCreateState([], [], []),
  name: 'Finance research',
  triggerType: 'event',
  targetKind: 'agent',
  ...overrides,
})

const render = (form: TriggerFormState, catalogue = true, eventLocked = false) => renderToStaticMarkup(
  <EventTriggerFields
    agentId="60000000-0000-4000-8000-000000000001"
    catalogue={catalogue}
    errors={{ instructions: 'Required' }}
    eventLocked={eventLocked}
    form={form}
    setForm={() => {}}
  />,
)

test('with the catalogue as shipped, an event trigger starts on what it holds', async () => {
  await i18n.changeLanguage('en-GB')
  const shipped = INTERNAL_EVENTS.map((entry: { name: string }) => entry.name)
  assert.equal(getDefaultInternalEventState().event, shipped[0] ?? 'open')
  if (shipped.length === 0) {
    const markup = render(eventForm())
    assert.doesNotMatch(markup, /id="trigger-internal-event"/, 'no picker with nothing to pick')
    assert.match(markup, /id="trigger-event-names"/, 'the open names, as before')
  }
})

test('the picker lists the catalogue by label and keeps Advanced for open events', async (t) => {
  withFinance(t)
  await i18n.changeLanguage('en-GB')
  const form = eventForm({ internalEvent: { event: FINANCE.name, values: {} } })
  const markup = render(form)
  assert.match(markup, /<select[^>]*id="trigger-internal-event"/)
  assert.match(markup, new RegExp(`<option value="${FINANCE.name.replace('.', '\\.')}"`))
  assert.match(markup, /<option value="open">Another event \(advanced\)<\/option><\/select>/, 'Advanced is last')
  assert.match(markup, /id="finance-research-instructions"/, 'the chosen event\'s own form')
  assert.match(markup, /id="instructions-error"[^>]*role="alert">Required</, 'its refusal on its field')
  assert.doesNotMatch(markup, /id="trigger-event-names"/)
  const open = render(eventForm({ internalEvent: { event: 'open', values: {} } }))
  assert.match(open, /id="trigger-event-names"/)
  assert.match(open, /id="trigger-event-filter"/)
  // A workflow's or the Personal Assistant's event trigger keeps the open form only.
  const workflow = render(form, false)
  assert.doesNotMatch(workflow, /trigger-internal-event|finance-research-instructions/)
  assert.match(workflow, /id="trigger-event-names"/)
  // An edit keeps its event: no choice, the event named.
  const edit = render(form, true, true)
  assert.doesNotMatch(edit, /<select[^>]*id="trigger-internal-event"/)
  assert.match(edit, /id="finance-research-instructions"/)
})

test('the form posts exactly the arm the server parses, create and edit alike', (t) => {
  withFinance(t)
  const values = { instructions: INSTRUCTIONS }
  const built = buildSubmitPayload(eventForm({ internalEvent: { event: FINANCE.name, values } }), 'create')
  assert.ok('payload' in built)
  const config = built.payload.config
  assert.deepEqual(config, { event: FINANCE.name, instructions: INSTRUCTIONS })
  assert.deepEqual(internalEventConfigArm(FINANCE).parse(config), config)
  assert.equal(internalEventChannelRule({ event: FINANCE.name, values }), 'public_project_channel')

  // The stored config, the server's own keys already redacted, read back and posted again unchanged.
  const record = {
    config: { event: FINANCE.name, instructions: INSTRUCTIONS }, createdAt: new Date(0).toISOString(), enabled: true,
    id: 'trigger', name: 'Finance research', status: 'active', type: 'event', updatedAt: new Date(0).toISOString(),
  } as AgentTriggerRecord
  const edited = getEditState(record, [])
  assert.deepEqual(edited.internalEvent, { event: FINANCE.name, values: { instructions: INSTRUCTIONS } })
  const resaved = buildSubmitPayload(edited, 'edit', record)
  assert.deepEqual('payload' in resaved ? resaved.payload.config : null, record.config)
  // Open events keep their names and filter.
  const open = buildSubmitPayload(eventForm({ eventNames: 'task.state_changed', internalEvent: { event: 'open', values: {} } }), 'create')
  assert.deepEqual('payload' in open ? open.payload.config : null, { events: ['task.state_changed'], prompt: '' })
  assert.deepEqual(internalEventStateFromConfig({ events: ['x'] }), { event: 'open', values: {} })
})

test('a refusal lands on the field its path names, and the rest on the banner', (t) => {
  withFinance(t)
  const refused = groupInternalEventRefusals({
    refusals: [
      { path: 'instructions.general', reason: 'String must contain at least 1 character(s)' },
      { path: 'targetChannelId', reason: '#leads is protected.' },
      { path: 'event', reason: 'no such internal event' },
      { path: 'config', reason: 'Unrecognized key(s) in object: \'surprise\'' },
    ],
  }, FINANCE.name)
  assert.deepEqual(refused.fields, {
    instructions: 'String must contain at least 1 character(s)',
    targetChannelId: '#leads is protected.',
    event: 'no such internal event',
  })
  assert.deepEqual(refused.rest, ['config: Unrecognized key(s) in object: \'surprise\''])
})

test('every shipped event has its label and description in all seven languages', () => {
  const locales = ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']
  for (const locale of locales) {
    const catalog = JSON.parse(readFileSync(new URL(`../src/i18n/locales/${locale}/triggers.json`, import.meta.url), 'utf8'))
    for (const entry of INTERNAL_EVENTS as readonly { labelKey: string; descriptionKey: string }[]) {
      for (const key of [entry.labelKey, entry.descriptionKey]) {
        const value = key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], catalog)
        assert.equal(typeof value, 'string', `${locale}: ${key}`)
      }
    }
  }
})
