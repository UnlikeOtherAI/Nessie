import assert from 'node:assert/strict'
import test from 'node:test'
import { classifyLiveRequest, liveResponseReceipt } from './requests.mjs'

const publicId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const otherId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
test('the paid guard permits exact POST heartbeat owners and refuses business writes', () => {
  for (const [path, expected] of [['/api/presence/heartbeat', 'presence_heartbeat'],
    ['/api/push-surfaces/heartbeat', 'push_surface_heartbeat']]) {
    assert.equal(classifyLiveRequest('POST', path, publicId), expected)
    assert.equal(classifyLiveRequest('DELETE', path, publicId), 'blocked_write')
    assert.equal(classifyLiveRequest('POST', `${path}/extra`, publicId), 'blocked_write')
  }
  for (const path of ['/api/site-agents', '/api/channels', '/api/auth/me/preferences', '/api/news/read',
    '/api/threads/thread-id/read', '/api/presence', '/api/push-surfaces', '/api/auth/logout']) {
    for (const method of ['POST', 'PATCH', 'PUT', 'DELETE']) {
      assert.equal(classifyLiveRequest(method, path, publicId), 'blocked_write')
    }
  }
  assert.equal(classifyLiveRequest('GET', '/api/events/stream', publicId), 'read')
  assert.equal(classifyLiveRequest('GET', '/api/activity', publicId), 'read')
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
  headers: () => { throw new Error('Full headers must stay in Chromium') }, request: () => ({ method: () => 'POST' }),
  json: async () => { onRead(); return body } })

test('no auth response body is read, including successful login redemption', async () => {
  let reads = 0
  for (const path of ['/api/auth/debug-login/redeem', '/api/auth/debug-login/issue', '/api/auth/refresh',
    '/api/auth/me', '/api/auth/accounts']) {
    const auth = response(path, { token: 'PRIVATE_AUTH_SENTINEL' }, () => { reads++ })
    auth.headerValue = async () => { throw new Error('Auth headers must stay in Chromium') }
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

test('billing diagnostics keep finite HTTP status and error code without financial or profile fields', async () => {
  for (const path of ['/api/billing/capability', '/api/billing/credits']) {
    const upstream = response(path, { data: { balance: 'PRIVATE_BALANCE', name: 'PRIVATE_PROFILE' },
      error: { code: 'UOA_BILLING_UNAVAILABLE', message: 'PRIVATE_UPSTREAM_DETAILS' } })
    upstream.status = () => 503
    const projected = await liveResponseReceipt(upstream)
    assert.equal(projected.receipt.status, 503)
    assert.equal(projected.receipt.code, 'UOA_BILLING_UNAVAILABLE')
    assert.equal(JSON.stringify(projected).includes('PRIVATE'), false)
  }
})
