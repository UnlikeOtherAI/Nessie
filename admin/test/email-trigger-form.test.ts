import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgentTriggerRecord } from '../src/lib/api-client'
import { buildSubmitPayload, getEditState } from '../src/components/features/triggers/trigger-config'
import { emailStateFromTrigger, isEmailReceivedTrigger } from '../src/components/features/triggers/email-trigger-form'
import { canRunTriggerNow } from '../src/components/features/triggers/trigger-presentation'

const account = '10000000-0000-4000-8000-000000000001'
const saved = (config: Record<string, unknown>) => ({ id: 'saved-email-watch', type: 'event', enabled: true,
  agentId: 'agent', name: 'Business notifications', status: 'active', config }) as unknown as AgentTriggerRecord

test('legacy email presentation never replaces its filter or adopts canonical sending authority', () => {
  const trigger = saved({ events: ['comms.email.received'], filter: { source: 'mailbox', connectionId: account },
    prompt: 'Keep the existing business notification instructions.' })
  const state = emailStateFromTrigger(trigger)
  assert.equal(canRunTriggerNow(trigger), false, 'Email received needs a real provider arrival, never Run now')
  assert.deepEqual(state, { replyBehavior: 'review', legacy: true, legacyAccountId: account,
    account: { id: account, kind: 'mailbox' } })
  const form = getEditState(trigger, [])
  const result = buildSubmitPayload({ ...form, prompt: 'A deliberate new instruction.', internalEvent: undefined }, 'edit', trigger)
  assert.ok('payload' in result)
  assert.deepEqual(result.payload.config?.filter, trigger.config.filter)
  assert.deepEqual(result.payload.config?.events, ['comms.email.received'])
  assert.equal(result.payload.config?.prompt, 'A deliberate new instruction.')
  assert.equal(Object.hasOwn(result.payload.config ?? {}, 'emailSource'), false)
})

test('canonical mailbox and correspondent are structural form choices, and mixed event watches stay advanced', () => {
  assert.equal(isEmailReceivedTrigger({ type: 'event' }), false, 'metadata without a definition is not an email watch')
  const source = { version: 1, account: { kind: 'mailbox', id: account },
    senderAccount: { kind: 'provider', id: '10000000-0000-4000-8000-000000000002' } }
  assert.deepEqual(emailStateFromTrigger(saved({ events: ['comms.email.received'], emailSource: source,
    emailReplyBehavior: 'automatic' })), { account: source.account, senderAccount: source.senderAccount,
    replyBehavior: 'automatic' })
  assert.equal(isEmailReceivedTrigger(saved({ events: ['comms.email.received', 'task.state_changed'] })), false)
  assert.equal(emailStateFromTrigger(saved({ events: ['comms.email.received', 'task.state_changed'] })), null)
})
