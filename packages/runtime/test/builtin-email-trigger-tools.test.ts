import assert from 'node:assert/strict'
import test from 'node:test'
import { parseEmailTriggerReplyToolArgs } from '../src/builtin-email-trigger-tools.js'
import { parseEmailTriggerSetupArgs } from '../src/builtin-email-trigger-setup-tools.js'

test('the exact-arrival reply verb has no arbitrary recipient or approval surface', () => {
  const input = { text: 'Už je to hotový, mrkni na poslední rozhodnutí.',
    message: { kind: 'mailbox', uid: 10, uidValidity: 7, folder: 'INBOX' } }
  assert.deepEqual(parseEmailTriggerReplyToolArgs('email_trigger_reply', input), input)
  for (const field of ['to', 'cc', 'bcc', 'from', 'subject', 'connectionId', 'approved', 'skipApproval', 'credential']) {
    assert.throws(() => parseEmailTriggerReplyToolArgs('email_trigger_reply', { ...input, [field]: 'unapproved' }), field)
  }
  assert.throws(() => parseEmailTriggerReplyToolArgs('email_trigger_reply', { ...input,
    message: { ...input.message, uid: 0 } }))
  assert.throws(() => parseEmailTriggerReplyToolArgs('email_trigger_reply_permission_request', {
    triggerId: '00000000-0000-4000-8000-000000000001', senderAddress: 'arbitrary@example.test', approved: true,
  }))
})

test('setup parses only registered structural choices, with no automatic consent or arbitrary recipient fields', () => {
  const id = '00000000-0000-4000-8000-000000000001'
  const input = { agentId: id, name: 'Rozhodnutí z e-mailů', account: { kind: 'mailbox', id },
    senderAccount: { kind: 'mailbox', id }, instructions: 'Jen když je třeba, pls.', replyBehavior: 'automatic' }
  assert.deepEqual(parseEmailTriggerSetupArgs('email_trigger_setup', input), input)
  const ownPaInput: Record<string, unknown> = { ...input }
  delete ownPaInput.agentId
  assert.deepEqual(parseEmailTriggerSetupArgs('email_trigger_setup', ownPaInput), ownPaInput)
  assert.deepEqual(parseEmailTriggerSetupArgs('email_trigger_setup_read', {}), {})
  for (const agentId of [null, '', 'self', 'Personal Assistant']) {
    assert.throws(() => parseEmailTriggerSetupArgs('email_trigger_setup', { ...input, agentId }))
    assert.throws(() => parseEmailTriggerSetupArgs('email_trigger_setup_read', { agentId }))
  }
  for (const field of ['to', 'cc', 'bcc', 'from', 'approved', 'skipApproval', 'credential', 'emailSource']) {
    assert.throws(() => parseEmailTriggerSetupArgs('email_trigger_setup', { ...input, [field]: true }), field)
  }
  assert.throws(() => parseEmailTriggerSetupArgs('email_trigger_setup_read', { agentId: id, credential: 'no' }))
})
