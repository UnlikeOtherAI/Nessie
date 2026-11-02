import assert from 'node:assert/strict'
import test from 'node:test'
import { SNSClient } from '@aws-sdk/client-sns'

import { resolveAgentMailReadiness } from '../src/readiness.js'
import { confirmAgentMailSubscription } from '../src/subscription.js'

test('confirmation uses the configured topic and authenticated unsubscribe, then closes its client', async (t) => {
  const config = resolveAgentMailReadiness({
    domain: 'nessie.works',
    inboundBucket: 'mail',
    sesRegion: 'eu-west-1',
    snsTopicArn: 'arn:aws:sns:eu-west-1:123456789012:mail',
  })
  assert.equal(config.ready, true)
  if (!config.ready) return
  let sent: unknown
  let destroyed = false
  t.mock.method(SNSClient.prototype, 'send', async (command: { input: unknown }) => {
    sent = command.input
    return {}
  })
  t.mock.method(SNSClient.prototype, 'destroy', () => { destroyed = true })
  await confirmAgentMailSubscription(config.config, 'signed-token')
  assert.deepEqual(sent, {
    AuthenticateOnUnsubscribe: 'true',
    Token: 'signed-token',
    TopicArn: config.config.snsTopicArn,
  })
  assert.equal(destroyed, true)
})

test('confirmation failures propagate for retry and close the client', async (t) => {
  const readiness = resolveAgentMailReadiness({
    domain: 'nessie.works', inboundBucket: 'mail', sesRegion: 'eu-west-1', snsTopicArn: 'topic',
  })
  if (!readiness.ready) throw new Error('fixture is incomplete')
  let destroyed = false
  t.mock.method(SNSClient.prototype, 'send', async () => { throw new Error('AWS unavailable') })
  t.mock.method(SNSClient.prototype, 'destroy', () => { destroyed = true })
  await assert.rejects(confirmAgentMailSubscription(readiness.config, 'token'), /AWS unavailable/)
  assert.equal(destroyed, true)
})
