import assert from 'node:assert/strict'
import test from 'node:test'

import { triggerWebhookPath } from '../trigger-webhook.js'

test('the shared address and a signed trigger\'s own address are the ones the API serves', () => {
  assert.equal(triggerWebhookPath(), '/api/triggers/webhook')
  assert.equal(
    triggerWebhookPath('4f7d1c00-0e64-4d10-a517-0d0b69c1d010'),
    '/api/triggers/4f7d1c00-0e64-4d10-a517-0d0b69c1d010/webhook',
  )
})
