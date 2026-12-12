import assert from 'node:assert/strict'
import test from 'node:test'
import { classifyLiveRequest, liveResponseReceipt } from './requests.mjs'

const publicId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const otherId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
test('the paid guard permits exact POST heartbeat owners and refuses business writes', () => {
  for (const [path, expected] of [['/api/v1/identity/presence/heartbeat', 'presence_heartbeat'],
    ['/api/v1/identity/push-surfaces/heartbeat', 'push_surface_heartbeat']]) {
    assert.equal(classifyLiveRequest('POST', path, publicId), expected)
    assert.equal(classifyLiveRequest('DELETE', path, publicId), 'blocked_write')
    assert.equal(classifyLiveRequest('POST', `${path}/extra`, publicId), 'blocked_write')
  }
  for (const path of ['/api/v1/comms/site-agents', '/api/v1/messaging/channels', '/api/auth/me/preferences', '/api/v1/billing-platform/news/read',
    '/api/v1/messaging/threads/thread-id/read', '/api/v1/identity/presence', '/api/v1/identity/push-surfaces', '/api/auth/logout']) {
    for (const method of ['POST', 'PATCH', 'PUT', 'DELETE']) {
      assert.equal(classifyLiveRequest(method, path, publicId), 'blocked_write')
    }
  }
  assert.equal(classifyLiveRequest('GET', '/api/v1/messaging/events/stream', publicId), 'read')
  assert.equal(classifyLiveRequest('GET', '/api/v1/messaging/activity', publicId), 'read')
})

test('ordinary auth and paid work require POST and the exact installation', () => {
  for (const path of ['/api/auth/refresh', '/api/auth/debug-login/issue', '/api/auth/debug-login/redeem']) {
    assert.equal(classifyLiveRequest('POST', path, publicId), 'auth_session')
    assert.equal(classifyLiveRequest('DELETE', path, publicId), 'blocked_write')
  }
  for (const operation of ['page', 'chat', 'procedures']) {
    const path = `/api/site-agent/embed/${publicId}/${operation}`
    assert.equal(classifyLiveRequest('POST', path, publicId), 'site_agent')
    assert.equal(classifyLiveRequest('POST', path, otherId), 'blocked_write')
    assert.equal(classifyLiveRequest('PATCH', path, publicId), 'blocked_write')
  }
})

const response = (path, body, onRead = () => {}) => ({ url: () => `https://api.example.test${path}`,
  status: () => 200, headerValue: async (name) => { assert.equal(name, 'x-request-id'); return null },
  headers: () => { throw new Error('Full headers must stay in Chromium') },
  request: () => ({ method: () => 'POST', postData: () => null }),
  json: async () => { onRead(); return body } })

test('no auth response body is read, including successful login redemption', async () => {
  let reads = 0
  for (const path of ['/api/auth/debug-login/redeem', '/api/auth/debug-login/issue', '/api/auth/refresh',
    '/api/auth/me', '/api/auth/accounts']) {
    const auth = response(path, { token: 'PRIVATE_AUTH_SENTINEL' }, () => { reads++ })
    auth.headerValue = async () => { throw new Error('Auth headers must stay in Chromium') }
    auth.request = () => ({ method: () => 'POST', postData: () => assert.fail('Auth request bodies stay in Chromium') })
    const result = await liveResponseReceipt(auth)
    assert.equal(JSON.stringify(result).includes('PRIVATE_AUTH_SENTINEL'), false)
    if (path.endsWith('/redeem')) assert.equal(result.receipt.operation, 'login_code_redemption')
    else assert.equal(result, null)
  }
  assert.equal(reads, 0)
})

test('site-agent receipts retain closed status and references while omitting model/page content', async () => {
  const body = { data: { observationId: publicId, pageEpoch: otherId, canTeach: true,
    action: { name: 'page_fill', arguments: { value: 'PRIVATE_PAGE_SENTINEL' } },
    reply: 'PRIVATE_MODEL_SENTINEL', procedureCandidate: 'PRIVATE_CANDIDATE_SENTINEL' } }
  const result = await liveResponseReceipt(response(`/api/site-agent/embed/${publicId}/chat`, body))
  assert.equal(result.receipt.action, 'page_fill')
  assert.equal(result.receipt.observationId, publicId)
  assert.equal(result.receipt.procedureCandidatePresent, true)
  assert.equal(result.receipt.replyPresent, true)
  assert.equal(JSON.stringify(result).includes('PRIVATE'), false)
  const pilot = await liveResponseReceipt(response('/api/site-agent/pilot', {
    data: { enabled: true, canTeach: true, installationPublicId: publicId, extra: 'PRIVATE_SENTINEL' },
  }))
  assert.deepEqual(pilot.pilot, { enabled: true, canTeach: true, installationPublicId: publicId })
  assert.equal(JSON.stringify(pilot).includes('PRIVATE'), false)
  const refusal = await liveResponseReceipt(response(`/api/site-agent/embed/${publicId}/procedures`, {
    data: { status: 'refused', reason: 'unsafe', text: 'PRIVATE_CANDIDATE' },
  }))
  assert.equal(refusal.receipt.reason, 'unsafe')
  assert.equal(JSON.stringify(refusal).includes('PRIVATE'), false)
  const malformed = await liveResponseReceipt(response(`/api/site-agent/embed/${publicId}/procedures`, {
    data: { status: 'refused', reason: 'PRIVATE_REASON' },
  }))
  assert.equal(malformed.receipt.reason, undefined)
})

test('proposal booleans describe successful answer DTOs only, never rejected raw model output', async () => {
  const path = `/api/site-agent/embed/${publicId}/chat`
  for (const candidate of [undefined, null, '', '   ', { text: 'PRIVATE_INVALID_CANDIDATE' }]) {
    const projected = await liveResponseReceipt(response(path, { data: { reply: '', procedureCandidate: candidate } }))
    assert.equal(projected.receipt.procedureCandidatePresent, false)
    assert.equal(projected.receipt.replyPresent, false)
    assert.equal(JSON.stringify(projected).includes('PRIVATE'), false)
  }
  const rejected = response(path, { error: { code: 'SITE_AGENT_MODEL_INVALID', message: 'PRIVATE_ERROR' },
    data: { reply: 'PRIVATE_UNTRUSTED_REPLY', procedureCandidate: 'PRIVATE_UNTRUSTED_CANDIDATE' } })
  rejected.status = () => 502
  const { receipt } = await liveResponseReceipt(rejected)
  assert.equal('procedureCandidatePresent' in receipt, false)
  assert.equal('replyPresent' in receipt, false)
  assert.equal(receipt.code, 'SITE_AGENT_MODEL_INVALID')
  assert.equal(JSON.stringify(receipt).includes('PRIVATE'), false)
})

test('previous tool receipts preserve bounded nested outcomes, omitting refs, values and unknown errors', async () => {
  const chat = response(`/api/site-agent/embed/${publicId}/chat`, { data: { reply: 'PRIVATE_REPLY' } })
  chat.request = () => ({ method: () => 'POST', postData: () => JSON.stringify({ page: 'PRIVATE_PAGE',
    messages: 'PRIVATE_MESSAGES', result: { name: 'page_fill', status: 'outcome_unknown', error: 'PRIVATE_ERROR',
      value: [{ status: 'dispatched', value: [{ ref: 'PRIVATE_REF', value: 'PRIVATE_VALUE', status: 'dispatched' }] },
        { status: 'outcome_unknown', value: [{ ref: 'PRIVATE_REF', status: 'outcome_unknown', error: 'value_reverted' }] },
        { status: 'failed', error: 'stale_target', value: [{ status: 'PRIVATE_STATUS', error: 'PRIVATE_ERROR' }] }],
    } }) })
  const { receipt } = await liveResponseReceipt(chat)
  assert.deepEqual(receipt.previousTool, { name: 'page_fill', status: 'outcome_unknown', fillResults: [
    { status: 'dispatched', fields: [{ status: 'dispatched' }] },
    { status: 'outcome_unknown', fields: [{ status: 'outcome_unknown', error: 'value_reverted' }] },
    { status: 'failed', error: 'stale_target', fields: [] },
  ] })
  assert.equal(JSON.stringify(receipt).includes('PRIVATE'), false)
  chat.request = () => ({ method: () => 'POST', postData: () => JSON.stringify({ result: { name: 'page_fill',
    status: 'dispatched', value: Array.from({ length: 100 }, () => ({ status: 'dispatched',
      value: Array.from({ length: 100 }, () => ({ status: 'dispatched', value: 'PRIVATE' })) })) } }) })
  const bounded = (await liveResponseReceipt(chat)).receipt.previousTool
  assert.equal(bounded.fillResults.length, 10)
  assert.ok(bounded.fillResults.every((result) => result.fields.length === 10))
  chat.request = () => ({ method: () => 'POST', postData: () => '{PRIVATE_MALFORMED' })
  const malformed = (await liveResponseReceipt(chat)).receipt
  assert.equal(malformed.toolReceiptUnavailable, true)
  assert.equal(JSON.stringify(malformed).includes('PRIVATE'), false)
  chat.request = () => ({ method: () => 'POST', postData: () => JSON.stringify({ result: {
    name: 'PRIVATE_TOOL', status: 'dispatched', value: 'PRIVATE_VALUE',
  } }) })
  assert.equal((await liveResponseReceipt(chat)).receipt.previousTool, undefined)
})

test('billing diagnostics keep finite HTTP status and error code without financial or profile fields', async () => {
  for (const path of ['/api/v1/billing-platform/billing/capability', '/api/v1/billing-platform/billing/credits']) {
    const upstream = response(path, { data: { balance: 'PRIVATE_BALANCE', name: 'PRIVATE_PROFILE' },
      error: { code: 'UOA_BILLING_UNAVAILABLE', message: 'PRIVATE_UPSTREAM_DETAILS' } })
    upstream.status = () => 503
    const projected = await liveResponseReceipt(upstream)
    assert.equal(projected.receipt.status, 503)
    assert.equal(projected.receipt.code, 'UOA_BILLING_UNAVAILABLE')
    assert.equal(JSON.stringify(projected).includes('PRIVATE'), false)
  }
})
