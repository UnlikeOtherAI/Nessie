import assert from 'node:assert/strict'
import test from 'node:test'

import { McpAuthError } from '@nessie/mcp-client'

import { callFirstPartyTool, sealConnectionCredential } from '../src/index.js'
import { createStandIn } from './api-app-stand-in.js'
import { apiAppSource } from './api-app-fixtures.js'

/**
 * The new sign-in methods, a customer-specific base and nested bodies,
 * through the one executor against a local stand-in server. The values and
 * shapes follow the vendors' documented requests; none of these was sent to a
 * real Freshdesk, Zendesk or Telegram account.
 */

const { seen, http, json, reset } = createStandIn()
const call = (definition: string, tool: string, args: unknown, accessToken: string) => callFirstPartyTool(
  apiAppSource(definition), tool, args, { accessToken, tenant: null, http })
const freshdesk = sealConnectionCredential({ subdomain: 'acme' }, 'fd-api-key')
const zendesk = sealConnectionCredential({ subdomain: 'acme-support' }, 'zd-oauth-token')
const TELEGRAM_TOKEN = '123456789:AAH-telegram_Secret-token'

test('Freshdesk sends its API key with Basic sign-in to the subdomain the connection was made for', async () => {
  reset(json(200, []))
  const result = await call('freshdesk', 'tickets_list', { filter: 'new_and_my_open', per_page: 5 }, freshdesk)
  assert.equal(result.success, true)
  assert.equal(seen[0]?.host, 'acme.freshdesk.com')
  assert.equal(seen[0]?.path, '/api/v2/tickets?filter=new_and_my_open&per_page=5')
  assert.equal(seen[0]?.headers.authorization, `Basic ${Buffer.from('fd-api-key:X').toString('base64')}`)
})

test('a list of scalars goes into the body as a list', async () => {
  reset(json(201, { id: 9 }))
  const result = await call('freshdesk', 'ticket_reply', {
    ticket_id: 42, body: '<p>Thanks, sorted.</p>', cc_emails: ['ops@example.com', 'boss@example.com'],
  }, freshdesk)
  assert.equal(result.success, true)
  assert.deepEqual([seen[0]?.method, seen[0]?.path], ['POST', '/api/v2/tickets/42/reply'])
  assert.deepEqual(JSON.parse(seen[0]?.body ?? ''), {
    body: '<p>Thanks, sorted.</p>', cc_emails: ['ops@example.com', 'boss@example.com'],
  })
  reset()
  const refused = await call('freshdesk', 'ticket_reply', { ticket_id: 42, body: 'x', cc_emails: ['not an email'] },
    freshdesk)
  assert.equal(refused.success, false)
  assert.equal(seen.length, 0)
})

test('Zendesk\'s comment is placed at its nested body path, with the OAuth token as a bearer', async () => {
  reset(json(200, { ticket: { id: 42 } }))
  const result = await call('zendesk', 'ticket_comment_add', {
    ticket_id: 42, comment: 'Internal: waiting on the supplier.', public: false,
  }, zendesk)
  assert.equal(result.success, true)
  assert.deepEqual([seen[0]?.method, seen[0]?.host, seen[0]?.path], ['PUT', 'acme-support.zendesk.com', '/api/v2/tickets/42'])
  assert.equal(seen[0]?.headers.authorization, 'Bearer zd-oauth-token')
  assert.deepEqual(JSON.parse(seen[0]?.body ?? ''), {
    ticket: { comment: { body: 'Internal: waiting on the supplier.', public: false } },
  })
})

test('no argument can add a body key the definition did not declare', async () => {
  reset()
  for (const args of [
    { ticket_id: 42, comment: 'x', public: true, ticket: { status: 'solved' } },
    { ticket_id: 42, comment: 'x', public: true, 'ticket.status': 'solved' },
    { ticket_id: 42, comment: { body: 'x' }, public: true },
  ]) assert.equal((await call('zendesk', 'ticket_comment_add', args, zendesk)).success, false)
  assert.equal(seen.length, 0)
})

test('Telegram\'s bot token travels as the first path segment and in no header', async () => {
  reset(json(200, { ok: true, result: { message_id: 7 } }))
  const result = await call('telegram', 'message_send', { chat_id: '-1001234567890', text: 'Ahoj 👋' }, TELEGRAM_TOKEN)
  assert.equal(result.success, true)
  assert.equal(seen[0]?.host, 'api.telegram.org')
  assert.equal(seen[0]?.path, `/bot${TELEGRAM_TOKEN}/sendMessage`)
  assert.equal(seen[0]?.headers.authorization, undefined)
  assert.deepEqual(JSON.parse(seen[0]?.body ?? ''), { chat_id: '-1001234567890', text: 'Ahoj 👋' })
  reset(json(200, { ok: true, result: [] }))
  await call('telegram', 'chat_get', { chat_id: '@nessie_news' }, TELEGRAM_TOKEN)
  assert.equal(seen[0]?.path, `/bot${TELEGRAM_TOKEN}/getChat?chat_id=%40nessie_news`)
})

test('a bot token stays one encoded path segment, and one with a space is refused', async () => {
  for (const token of ['abc/../../evil', 'abc?x=1', 'abc#x']) {
    reset(json(200, { ok: true, result: {} }))
    await call('telegram', 'bot_get', {}, token)
    assert.equal(seen[0]?.host, 'api.telegram.org', token)
    assert.deepEqual(seen[0]?.path.split('/').slice(2), ['getMe'], token)
    assert.ok(seen[0]?.path.startsWith(`/bot${encodeURIComponent(token)}/`), token)
  }
  reset()
  assert.equal((await call('telegram', 'bot_get', {}, 'abc def')).success, false)
  assert.equal(seen.length, 0)
})

test('a sealed connection whose values were tampered with sends nothing', async () => {
  reset()
  for (const sealed of [
    JSON.stringify({ subdomain: 'evil.example.com', apiKey: 'fd-api-key' }),
    JSON.stringify({ subdomain: 'acme', apiKey: 'fd-api-key', baseUrl: 'https://evil.example.com' }),
    JSON.stringify({ apiKey: 'fd-api-key' }),
    'fd-api-key',
  ]) {
    const result = await call('freshdesk', 'agent_me', {}, sealed)
    assert.deepEqual([result.success, result.output],
      [false, 'This Freshdesk connection needs its details again. Reconnect Freshdesk.'])
  }
  assert.equal(seen.length, 0)
})

test('a destination that resolves to a private address receives no credential', async () => {
  reset()
  const result = await callFirstPartyTool(apiAppSource('freshdesk'), 'agent_me', {}, {
    accessToken: freshdesk, tenant: null, http: { ...http, resolveHost: async () => ['10.0.0.7'] },
  })
  assert.equal(result.success, false)
  assert.equal(seen.length, 0)
})

test('Telegram rejecting the token is a rejected credential', async () => {
  reset(json(401, { ok: false, error_code: 401, description: 'Unauthorized' }))
  await assert.rejects(call('telegram', 'bot_get', {}, TELEGRAM_TOKEN), (error: unknown) => error instanceof McpAuthError)
})
