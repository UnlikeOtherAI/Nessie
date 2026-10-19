import assert from 'node:assert/strict'
import test from 'node:test'

import {
  COMMS_ATTENTION_ALERT_TOPIC,
  COMMS_META_HISTORY_TOPIC,
  COMMS_META_VERIFY_SWEEP_TOPIC,
  COMMS_META_VERIFY_TOPIC,
  COMMS_META_WEBHOOK_TOPIC,
  CommsAttentionAlertJobPayloadSchema,
  CommsEndpointDisconnectInputSchema,
  CommsEndpointRepliesInputSchema,
  CommsMetaConnectCompleteInputSchema,
  CommsMetaConnectCompleteResponseSchema,
  CommsMetaConnectSessionSchema,
  CommsMetaConnectStartResponseSchema,
  CommsMetaHistoryJobPayloadSchema,
  CommsMetaStatusSchema,
  CommsMetaVerifyJobPayloadSchema,
  CommsMetaWebhookJobPayloadSchema,
} from '../customer-comms-meta.js'

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

test('the queue topics are the names the worker registers', () => {
  assert.deepEqual([
    COMMS_META_WEBHOOK_TOPIC, COMMS_META_HISTORY_TOPIC, COMMS_META_VERIFY_SWEEP_TOPIC,
    COMMS_META_VERIFY_TOPIC, COMMS_ATTENTION_ALERT_TOPIC,
  ], [
    'comms.meta.webhook', 'comms.meta.history', 'comms.meta.verify-sweep',
    'comms.meta.verify', 'comms.attention.alert',
  ])
})

test('job payloads parse their own shape and refuse another', () => {
  assert.equal(CommsMetaWebhookJobPayloadSchema.safeParse({
    rawBody: '{"object":"page","entry":[]}', receivedAt: '2026-09-28T10:00:00.000Z',
  }).success, true)
  assert.equal(CommsMetaWebhookJobPayloadSchema.safeParse({
    rawBody: '{}', receivedAt: 'now',
  }).success, false)
  assert.equal(CommsMetaHistoryJobPayloadSchema.safeParse({ endpointId: uuid(1) }).success, true)
  assert.equal(CommsMetaHistoryJobPayloadSchema.safeParse({ endpointId: 'page-1' }).success, false)
  assert.equal(CommsMetaVerifyJobPayloadSchema.safeParse({ connectionId: uuid(2) }).success, true)
  assert.equal(CommsMetaVerifyJobPayloadSchema.safeParse({}).success, false)
})

test('an attention alert payload is one of its four reasons', () => {
  assert.equal(CommsAttentionAlertJobPayloadSchema.safeParse({
    reason: 'channel_needs_reconnecting', endpointId: uuid(1), healthRevision: 2,
  }).success, true)
  const help = CommsAttentionAlertJobPayloadSchema.parse({
    reason: 'agent_needs_help', conversationId: uuid(3), revision: 7, agentId: uuid(4),
  })
  assert.equal(help.reason, 'agent_needs_help')
  assert.equal(CommsAttentionAlertJobPayloadSchema.safeParse({
    reason: 'auto_replies_paused', conversationId: uuid(3), revision: 8, agentId: null,
  }).success, true)
  assert.equal(CommsAttentionAlertJobPayloadSchema.safeParse({
    reason: 'crm_identity_lost', endpointId: uuid(5), healthRevision: 1,
  }).success, true)
})

test('an attention alert payload refuses a reason without its subject', () => {
  assert.equal(CommsAttentionAlertJobPayloadSchema.safeParse({
    reason: 'channel_needs_reconnecting', conversationId: uuid(3), revision: 2,
  }).success, false)
  assert.equal(CommsAttentionAlertJobPayloadSchema.safeParse({
    reason: 'agent_needs_help', endpointId: uuid(1), healthRevision: 2,
  }).success, false)
  assert.equal(CommsAttentionAlertJobPayloadSchema.safeParse({
    reason: 'channel_needs_reconnecting', endpointId: uuid(1), healthRevision: 0,
  }).success, false)
  assert.equal(CommsAttentionAlertJobPayloadSchema.safeParse({
    reason: 'crm_identity_lost', conversationId: uuid(3), revision: 2, agentId: null,
  }).success, false)
  assert.equal(CommsAttentionAlertJobPayloadSchema.safeParse({
    reason: 'lonely', conversationId: uuid(3), revision: 2, agentId: null,
  }).success, false)
})

test('status and start responses parse, and a start refuses a relative dialog URL', () => {
  assert.equal(CommsMetaStatusSchema.safeParse({ configured: true, humanAgentWindow: false }).success, true)
  assert.equal(CommsMetaStatusSchema.safeParse({ configured: 'yes', humanAgentWindow: false }).success, false)
  assert.equal(CommsMetaConnectStartResponseSchema.safeParse({
    authorizeUrl: 'https://www.facebook.com/v26.0/dialog/oauth?client_id=1', sessionId: uuid(9),
  }).success, true)
  assert.equal(CommsMetaConnectStartResponseSchema.safeParse({
    authorizeUrl: '/dialog/oauth', sessionId: uuid(9),
  }).success, false)
})

test('a connect session lists each Page with its two accounts', () => {
  const parsed = CommsMetaConnectSessionSchema.parse({
    id: uuid(1),
    status: 'authorized',
    failureCode: null,
    pages: [{
      pageId: '101', pageName: 'Harbour Books',
      facebook: { available: true, reason: null, endpointId: null },
      instagram: {
        available: false, reason: 'connected_elsewhere', endpointId: null, username: 'harbourbooks',
      },
    }, {
      pageId: '102', pageName: 'Kavárna U Mostu',
      facebook: { available: false, reason: 'missing_page_task', endpointId: uuid(5) },
      instagram: null,
    }],
    teams: [{ id: uuid(6), name: 'Support' }],
  })
  assert.equal(parsed.pages[0]!.instagram?.username, 'harbourbooks')
  assert.equal(parsed.pages[1]!.instagram, null)
})

test('a connect session refuses an unknown status or failure code', () => {
  const base = { id: uuid(1), failureCode: null, pages: [], teams: [] }
  assert.equal(CommsMetaConnectSessionSchema.safeParse({ ...base, status: 'expired' }).success, true)
  assert.equal(CommsMetaConnectSessionSchema.safeParse({ ...base, status: 'abandoned' }).success, false)
  assert.equal(CommsMetaConnectSessionSchema.safeParse({
    ...base, status: 'failed', failureCode: 'access_denied',
  }).success, false)
  assert.equal(CommsMetaConnectSessionSchema.safeParse({
    ...base,
    status: 'authorized',
    pages: [{
      pageId: '101', pageName: 'Harbour Books',
      facebook: { available: false, reason: 'banned', endpointId: null },
      instagram: null,
    }],
  }).success, false, 'an unavailable account names one of the three reasons')
})

test('completing a connect is strict and bounded', () => {
  const valid = {
    teamId: uuid(6),
    selections: [{ pageId: '101', facebook: true, instagram: false }],
    repliesEnabled: true,
  }
  assert.equal(CommsMetaConnectCompleteInputSchema.safeParse(valid).success, true)
  assert.equal(CommsMetaConnectCompleteInputSchema.safeParse({ ...valid, selections: [] }).success, false)
  assert.equal(CommsMetaConnectCompleteInputSchema.safeParse({
    ...valid, selections: [{ pageId: '101', facebook: true, instagram: false, token: 'x' }],
  }).success, false)
  assert.equal(CommsMetaConnectCompleteInputSchema.safeParse({ ...valid, organizationId: uuid(1) }).success, false)
  assert.equal(CommsMetaConnectCompleteInputSchema.safeParse({
    ...valid, selections: Array.from({ length: 51 }, (_, i) => ({
      pageId: String(i), facebook: true, instagram: true,
    })),
  }).success, false)
  assert.equal(CommsMetaConnectCompleteResponseSchema.safeParse({
    endpoints: [{ id: uuid(7), provider: 'facebook', label: 'Harbour Books' }],
  }).success, true)
  assert.equal(CommsMetaConnectCompleteResponseSchema.safeParse({
    endpoints: [{ id: uuid(7), provider: 'messenger', label: 'Harbour Books' }],
  }).success, false)
})

test('replies and disconnect inputs are explicit', () => {
  assert.equal(CommsEndpointRepliesInputSchema.safeParse({ enabled: false }).success, true)
  assert.equal(CommsEndpointRepliesInputSchema.safeParse({ enabled: 'off' }).success, false)
  assert.equal(CommsEndpointDisconnectInputSchema.safeParse({ confirm: true }).success, true)
  assert.equal(CommsEndpointDisconnectInputSchema.safeParse({ confirm: false }).success, false)
  assert.equal(CommsEndpointDisconnectInputSchema.safeParse({}).success, false)
})
