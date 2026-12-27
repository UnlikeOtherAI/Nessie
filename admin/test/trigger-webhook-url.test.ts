import assert from 'node:assert/strict'
import test from 'node:test'

import type { AgentTriggerRecord } from '../src/lib/api-client'
import { callsOwnAddress, triggerWebhookUrl } from '../src/components/features/triggers/trigger-webhook-url'

type Webhook = Pick<AgentTriggerRecord, 'config' | 'hasWebhookSigningSecret' | 'type'>

const webhook = (change: Partial<Webhook> = {}): Webhook => ({ type: 'webhook', config: {}, ...change })

test('the address shown is the one the server serves', () => {
  const page = globalThis as { window?: unknown }
  const before = page.window
  page.window = { location: { origin: 'https://nessie.example/' } }
  try {
    assert.equal(triggerWebhookUrl(), 'https://nessie.example/api/triggers/webhook')
    assert.equal(triggerWebhookUrl('trigger-1'), 'https://nessie.example/api/triggers/trigger-1/webhook')
  } finally {
    page.window = before
  }
})

test('a signed sender calls its trigger\'s own address, a bearer key the shared one', () => {
  assert.equal(callsOwnAddress(webhook()), false)
  assert.equal(callsOwnAddress(webhook({ config: { untrustedInput: {} } })), false)
  assert.equal(callsOwnAddress(webhook({ hasWebhookSigningSecret: true })), true)
  assert.equal(callsOwnAddress(webhook({ config: { sentry: {} } })), true)
})
