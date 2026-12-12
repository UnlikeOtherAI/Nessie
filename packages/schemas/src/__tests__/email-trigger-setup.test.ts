import assert from 'node:assert/strict'
import test from 'node:test'
import { EmailTriggerSetupSchema, EmailTriggerSourceSchema } from '../email-trigger-setup.js'

const account = { kind: 'mailbox', id: '00000000-0000-4000-8000-000000000001' }

test('email setup names registered accounts without asking for event names or addresses', () => {
  assert.deepEqual(EmailTriggerSetupSchema.parse({ account, name: 'Incoming decisions' }), {
    account, name: 'Incoming decisions', instructions: '', replyBehavior: 'review',
  })
  assert.equal(EmailTriggerSetupSchema.safeParse({ account, name: 'Watch', to: 'arbitrary@example.test' }).success, false)
  assert.equal(EmailTriggerSetupSchema.safeParse({ account: { ...account, id: 'arbitrary@example.test' }, name: 'Watch' }).success, false)
  assert.equal(EmailTriggerSourceSchema.safeParse({ version: 1, account, approved: true }).success, false)
})
