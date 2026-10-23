import assert from 'node:assert/strict'
import test from 'node:test'

import { buildSubmitPayload, getEditState } from '../src/components/features/triggers/trigger-config'
import type { AgentTriggerRecord } from '../src/lib/api-client'

test('editing personal mail instructions preserves the task and exact account filter', () => {
  const config = { events: ['comms.email.received'], filter: { connectionId: 'business', source: 'mailbox' },
    prompt: 'Read every new message and report what needs my attention.' }
  const record = { id: 'trigger', type: 'event', agentId: 'assistant', name: 'Business mail',
    enabled: true, config } as AgentTriggerRecord
  const edited = getEditState(record, [])
  assert.equal(edited.prompt, config.prompt)
  const saved = buildSubmitPayload(edited, 'edit', record)
  assert.deepEqual('payload' in saved ? saved.payload.config : null, config)
  const cleared = buildSubmitPayload({ ...edited, prompt: '' }, 'edit', record)
  assert.deepEqual('payload' in cleared ? cleared.payload.config : null,
    { events: config.events, filter: config.filter, prompt: '' })
})

test('open event validation cannot save malformed filters or lend instructions to workflows', () => {
  const form = getEditState({ type: 'event', agentId: 'assistant', name: 'Mail', enabled: true,
    config: { events: ['comms.email.received'], prompt: 'Read new mail.' } } as AgentTriggerRecord, [])
  for (const eventFilter of ['[1]', '{', 'null']) {
    assert.ok('error' in buildSubmitPayload({ ...form, eventFilter }, 'create'))
  }
  const workflow = buildSubmitPayload({ ...form, targetKind: 'workflow' }, 'create')
  assert.deepEqual('payload' in workflow ? workflow.payload.config : null, { events: ['comms.email.received'] })
})

test('a missing trigger name is returned as a field validation error', () => {
  const form = getEditState({ type: 'event', agentId: 'assistant', name: 'Mail', enabled: true,
    config: { events: ['comms.email.received'], prompt: 'Read new mail.' } } as AgentTriggerRecord, [])
  const result = buildSubmitPayload({ ...form, name: '   ' }, 'create')
  assert.deepEqual('error' in result ? { field: result.field } : null, { field: 'name' })
})
