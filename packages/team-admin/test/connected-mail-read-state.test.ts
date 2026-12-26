import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { sealSecret } from '@nessie/comms-connect'
import { privateGmailInboxChanges, privateGmailMessageThreadId } from '../src/comms-private-gmail-sweep.js'
import { readConnectedMailConversation } from '../src/connected-mail.js'
import { markConnectedMailConversationRead } from '../src/connected-mail-read-state.js'
const org = '11111111-1111-4111-8111-111111111111'
const account = '22222222-2222-4222-8222-222222222222'
const user = '33333333-3333-4333-8333-333333333333'
const team = '44444444-4444-4444-8444-444444444444'
const scopes = ['https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/gmail.modify']
const message = (id: string) => ({ id, threadId: 'thread', internalDate: '0', labelIds: ['UNREAD'],
  payload: { headers: [{ name: 'From', value: 'sender@example.com' }, { name: 'Subject', value: 'Subject' }],
    mimeType: 'text/plain', body: { data: Buffer.from('Body').toString('base64url') } } })
const prisma = { commsConnection: {
  findMany: async () => [{ id: account, grantedScopes: scopes, disabledCapabilities: [], status: 'active' }],
  findUnique: async () => ({ id: account, organizationId: org, ownerUserId: user, teamId: team,
    provider: 'google', externalTenantId: 'google', externalUserId: 'owner@example.com',
    grantedScopes: scopes, disabledCapabilities: [], status: 'active', credential: {
      accessTokenCiphertext: sealSecret('test-secret', 'access-token', 'comms.credential'),
      refreshTokenCiphertext: null, expiresAt: null,
    } }),
} } as unknown as PrismaClient
const actor = { organizationId: org, teamId: team, userId: user }
const input = { accountId: account, source: 'gmail' as const, threadId: 'thread' }
test('background read is GET-only; explicit human open marks displayed IDs and leaves a later arrival unread', async () => {
  const calls: Array<{ method: string; ids?: string[] }> = []
  let later = false
  const deps = { encryptionSecret: 'test-secret', fetchImpl: async (_url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const ids = method === 'POST' ? (JSON.parse(String(init?.body)) as { ids: string[] }).ids : undefined
    calls.push({ method, ...(ids ? { ids } : {}) })
    return method === 'POST' ? new Response(null, { status: 204 })
      : new Response(JSON.stringify({ messages: [message('first'), ...(later ? [message('later')] : [])] }))
  } }
  const displayed = await readConnectedMailConversation(prisma, actor, input, deps)
  assert.deepEqual(calls, [{ method: 'GET' }])
  later = true
  await markConnectedMailConversationRead(prisma, actor, {
    ...input, messageIds: displayed.messages.map((row) => row.id),
  }, deps)
  assert.deepEqual(calls, [{ method: 'GET' }, { method: 'GET' }, { method: 'POST', ids: ['first'] }])
})
test('human mark refuses an unrelated provider message without a write', async () => {
  let writes = 0
  const deps = { encryptionSecret: 'test-secret', fetchImpl: async (_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') writes += 1
    return new Response(JSON.stringify({ messages: [message('first')] }))
  } }
  await assert.rejects(markConnectedMailConversationRead(prisma, actor, { ...input, messageIds: ['foreign'] }, deps))
  assert.equal(writes, 0)
})

test('a Gmail quota failure leaves sign-in intact and logs only the operation and classification', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {})
  const deps = { encryptionSecret: 'test-secret', fetchImpl: async () => new Response(JSON.stringify({
    error: { message: 'private provider detail', errors: [{ reason: 'userRateLimitExceeded' }] },
  }), { status: 403 }) }
  await assert.rejects(readConnectedMailConversation(prisma, actor, input, deps), { code: 'PROVIDER_FAILED' })
  assert.deepEqual(warn.mock.calls.map((call) => call.arguments), [
    ['[connected-mail] Gmail read failed', { operation: 'thread', status: 403, quota: true, retryable: true }],
  ])
})

test('private reply index discards the result if the mailbox disappears during the read', async () => {
  let revoked = false
  const scoped = { commsConnection: {
    findMany: async () => revoked ? [] : prisma.commsConnection.findMany(),
    findUnique: async () => revoked ? null : prisma.commsConnection.findUnique({ where: { id: account } }),
  } } as unknown as PrismaClient
  let calls = 0
  const deps = { encryptionSecret: 'test-secret', sharedGmailHistory: true, fetchImpl: async () => {
    calls++
    revoked = true
    return new Response(JSON.stringify({ threads: [{ id: 'private', historyId: '42' }] }))
  } }
  await assert.rejects(privateGmailInboxChanges(scoped, actor, account, deps), { code: 'NOT_FOUND' })
  await assert.rejects(privateGmailInboxChanges(scoped, actor, account, deps), { code: 'NOT_FOUND' })
  assert.equal(calls, 1)
})

test('private thread lookup checks access twice, handles missing mail and sanitizes quota failures', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {})
  let revoked = false
  const scoped = { commsConnection: {
    findMany: async () => revoked ? [] : prisma.commsConnection.findMany(),
    findUnique: async () => revoked ? null : prisma.commsConnection.findUnique({ where: { id: account } }),
  } } as unknown as PrismaClient
  const lookup = (status: number) => privateGmailMessageThreadId(scoped, actor, account, {
    encryptionSecret: 'test-secret', sharedGmailHistory: true, fetchImpl: async () => {
      if (status === 200) revoked = true
      return new Response(JSON.stringify(status === 200 ? { threadId: 'private' }
        : { error: { message: 'private detail', errors: [{ reason: 'userRateLimitExceeded' }] } }), { status })
    },
  }, { providerMessageId: 'sent', rfcMessageId: null })
  assert.equal(await lookup(404), null)
  await assert.rejects(lookup(429), { code: 'PROVIDER_FAILED', quota: true })
  assert.deepEqual(warn.mock.calls.map((call) => call.arguments), [
    ['[connected-mail] Gmail read failed', { operation: 'backfill', status: 429, quota: true, retryable: true }],
  ])
  await assert.rejects(lookup(200), { code: 'NOT_FOUND' })
})
