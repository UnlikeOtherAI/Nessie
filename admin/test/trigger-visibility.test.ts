import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildSubmitPayload,
  getDefaultCreateState,
  getEditState,
  type TriggerFormState,
} from '../src/components/features/triggers/trigger-config'
import {
  defaultTriggerVisibility,
  formTriggerVisibility,
  isPrivateWebhookConversion,
  triggerVisibilityIsChosen,
} from '../src/components/features/triggers/trigger-visibility'
import type { AgentRecord, AgentTriggerRecord, ChannelRecord } from '../src/lib/api-client'

// Private or team-wide (docs/standards/trigger-visibility.md): the editor asks
// only where the person chooses, shows the default for the type until they
// pick, and an edit posts it once they pick.

const SHARED = { agentKind: 'shared', channelIds: ['room-1'], id: 'agent-1', name: 'Scout', visibility: 'team' } as unknown as AgentRecord
const OWNED = { ...SHARED, id: 'agent-2', visibility: 'private' } as unknown as AgentRecord
const ASSISTANT = { ...SHARED, agentKind: 'personal_assistant', id: 'agent-3' } as unknown as AgentRecord
const channels = [{ id: 'room-1', label: 'leads' }] as unknown as ChannelRecord[]

const form = (overrides: Partial<TriggerFormState> = {}): TriggerFormState => ({
  ...getDefaultCreateState([SHARED], channels, []),
  name: 'Morning check',
  ...overrides,
})

const posted = (state: TriggerFormState, agent: AgentRecord | undefined, mode: 'create' | 'edit' = 'create',
  trigger?: AgentTriggerRecord) => {
  const result = buildSubmitPayload(state, mode, trigger, undefined, agent)
  assert.ok('payload' in result, 'error' in result ? result.error : '')
  return result.payload.visibility
}

test('a schedule starts as its creator\'s and anything woken from outside as the team\'s', () => {
  assert.equal(defaultTriggerVisibility('scheduled'), 'private')
  assert.equal(defaultTriggerVisibility('interval'), 'private')
  for (const type of ['manual', 'webhook', 'event'] as const) assert.equal(defaultTriggerVisibility(type), 'team')
  assert.equal(formTriggerVisibility(form({ triggerType: 'interval' })), 'private')
  assert.equal(formTriggerVisibility(form({ triggerType: 'manual' })), 'team')
})

test('what the person picked stays when they change the type', () => {
  const picked = form({ triggerType: 'webhook', visibility: 'private' })
  assert.equal(formTriggerVisibility(picked), 'private')
  assert.equal(formTriggerVisibility({ ...picked, triggerType: 'interval' }), 'private')
  assert.equal(formTriggerVisibility(form({ triggerType: 'interval', visibility: 'team' })), 'team')
})

test('the editor asks on a shared agent, for the types a person chooses', () => {
  for (const triggerType of ['manual', 'scheduled', 'interval', 'webhook'] as const) {
    assert.equal(triggerVisibilityIsChosen(form({ triggerType }), SHARED), true, triggerType)
  }
  const openEvent = form({ triggerType: 'event', email: undefined, internalEvent: { event: 'open', values: {} } })
  assert.equal(triggerVisibilityIsChosen(openEvent, SHARED), true)
})

test('the editor does not ask where the answer is not the person\'s to give', () => {
  const manual = form()
  assert.equal(triggerVisibilityIsChosen(manual, ASSISTANT), false, 'the Personal Assistant acts for its person')
  assert.equal(triggerVisibilityIsChosen(manual, OWNED), false, 'a private agent is its owner\'s already')
  assert.equal(triggerVisibilityIsChosen(manual, undefined), false)
  assert.equal(triggerVisibilityIsChosen(form({ targetKind: 'workflow' }), SHARED), false)
  for (const triggerType of ['ticket_changed', 'document_changed'] as const) {
    assert.equal(triggerVisibilityIsChosen(form({ triggerType }), SHARED), false, triggerType)
  }
  const catalogue = form({ triggerType: 'event', email: undefined,
    internalEvent: { event: 'board.issue_arrived' as never, values: {} } })
  assert.equal(triggerVisibilityIsChosen(catalogue, SHARED), false, 'a catalogue event wakes the agent as itself')
  assert.equal(triggerVisibilityIsChosen(form({ triggerType: 'event' }), SHARED), false,
    'an email trigger belongs to the person whose mail it answers')
  const sentry = form({ triggerType: 'webhook' })
  sentry.webhook = { ...sentry.webhook!, source: 'sentry' }
  assert.equal(triggerVisibilityIsChosen(sentry, SHARED), false)
})

test('a create posts what the form shows, and nothing where it did not ask', () => {
  assert.equal(posted(form({ triggerType: 'manual' }), SHARED), 'team')
  assert.equal(posted(form({ triggerType: 'manual', visibility: 'private' }), SHARED), 'private')
  assert.equal(posted(form({ triggerType: 'interval' }), SHARED), 'private')
  assert.equal(posted(form({ triggerType: 'interval', visibility: 'team' }), SHARED), 'team')
  assert.equal(posted(form({ triggerType: 'manual', visibility: 'team' }), ASSISTANT), undefined)
  assert.equal(posted(form({ triggerType: 'manual', visibility: 'team' }), OWNED), undefined)
})

const saved = (overrides: Partial<AgentTriggerRecord> = {}): AgentTriggerRecord => ({
  agentId: SHARED.id, config: {}, createdAt: '2026-12-01T09:00:00.000Z', enabled: true, id: 'trigger-1',
  name: 'Morning check', status: 'active', targetChannelId: 'room-1', type: 'manual',
  updatedAt: '2026-12-01T09:00:00.000Z', visibility: 'team', ...overrides,
} as AgentTriggerRecord)

test('an edit can restore the original visibility while the same editor is open', () => {
  const trigger = saved()
  const state = getEditState(trigger, channels)
  assert.equal(state.visibility, undefined)
  assert.equal(posted(state, SHARED, 'edit', trigger), undefined, 'renaming it does not restate whose it is')
  assert.equal(posted({ ...state, visibility: 'private' }, SHARED, 'edit', trigger), 'private')
  assert.equal(posted({ ...state, visibility: 'team' }, SHARED, 'edit', trigger), 'team')
  const mine = saved({ visibility: 'private' })
  assert.equal(posted(getEditState(mine, channels), SHARED, 'edit', mine), undefined)
  assert.equal(posted({ ...getEditState(mine, channels), visibility: 'team' }, SHARED, 'edit', mine), 'team')
})

test('a row cached before the server said whose it is never changes hands by being edited', () => {
  const cached = saved({ type: 'interval', config: { interval_minutes: 60 } })
  delete (cached as { visibility?: string }).visibility
  const state = getEditState(cached, channels)
  assert.equal(state.visibility, undefined)
  // The default for a schedule is private; an edit must not post that as a change.
  assert.equal(posted(state, SHARED, 'edit', cached), undefined)
  assert.equal(posted({ ...state, visibility: 'team' }, SHARED, 'edit', cached), 'team', 'unless the person picks')
})

test('a completed one-off can change visibility without adding another run time', () => {
  const trigger = saved({ type: 'scheduled', done: true, enabled: false, status: 'paused', visibility: 'private' })
  const state = getEditState(trigger, channels)
  const result = buildSubmitPayload({ ...state, visibility: 'team' }, 'edit', trigger, undefined, SHARED)
  assert.ok('payload' in result)
  assert.equal(result.payload.visibility, 'team')
  assert.equal(result.payload.nextRunAt, undefined)
  assert.equal(result.payload.config, undefined)
})

test('a saved Sentry webhook remains fixed even when an older draft says generic', () => {
  const trigger = saved({ type: 'webhook', config: { sentry: {} } })
  const staleDraft = form({ triggerType: 'webhook', visibility: 'private' })
  assert.equal(triggerVisibilityIsChosen(staleDraft, SHARED, trigger), false)
  assert.equal(posted(staleDraft, SHARED, 'edit', trigger), undefined)
  assert.equal(isPrivateWebhookConversion(trigger, 'private'), false)
  const generic = saved({ type: 'webhook' })
  assert.equal(isPrivateWebhookConversion(generic, 'private'), true)
  assert.equal(isPrivateWebhookConversion(generic, 'team'), false)
})

test('untrusted input is private, explicit about CRM writes and immutable on edit', () => {
  const initial = form({ triggerType: 'webhook', visibility: 'team' })
  assert.ok(initial.webhook)
  const state = { ...initial, webhook: { ...initial.webhook, source: 'untrusted' as const,
    intake: { categories: 'Support, Výzkum' } } }
  assert.equal(triggerVisibilityIsChosen(state, SHARED), false)
  const result = buildSubmitPayload(state, 'create', undefined, undefined, SHARED)
  assert.ok('payload' in result)
  assert.equal(result.payload.visibility, 'private')
  assert.deepEqual(result.payload.config, { untrustedInput: { categories: ['Support', 'Výzkum'] } })
  const switchedOff = { ...state, webhook: { ...state.webhook, intake: { ...state.webhook.intake, crm: undefined } } }
  const withoutCrm = buildSubmitPayload(switchedOff, 'create', undefined, undefined, SHARED)
  assert.ok('payload' in withoutCrm)
  assert.deepEqual(withoutCrm.payload.config, result.payload.config)
  const saved = { ...result.payload, type: 'webhook', agentId: SHARED.id } as AgentTriggerRecord
  const edit = buildSubmitPayload(state, 'edit', saved, undefined, SHARED)
  assert.ok('payload' in edit)
  assert.equal(edit.payload.config, undefined)
  const invalid = { ...state, webhook: { ...state.webhook, intake: { categories: 'one, one' } } }
  assert.ok('error' in buildSubmitPayload(invalid, 'create', undefined, undefined, SHARED))
})
