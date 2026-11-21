import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify from 'fastify'
import { Prisma, type PrismaClient } from '@prisma/client'

import { registerRawBodyJsonParser } from '../src/lib/raw-body-json-parser.js'
import { redactRequestLogUrl } from '../src/lib/request-log-url.js'
import { resolveGlobalRateLimitBucket } from '../src/routes/auth-rate-limit.js'
import { registerChannelWebhookRoutes } from '../src/routes/channel-webhooks.js'
import {
  CHANNEL_WEBHOOK_CONTENT_MAX,
  channelWebhookContent,
} from '../src/services/channel-webhook-payload.js'
import { hashChannelWebhookToken } from '../src/services/channel-webhooks.js'
import type { RouteDeps } from '../src/routes/types.js'

// Incoming channel webhooks (docs/standards/channel-webhooks.md): what a body
// becomes, the public intake's refusals and its one message per delivery. The
// management routes and their authority run against Postgres in
// `channel-webhooks-postgres.test.ts`.

test('a body becomes message text from the fields other tools already send', () => {
  assert.deepEqual(channelWebhookContent({ kind: 'json', value: { text: 'Deploy finished' } }),
    { kind: 'content', content: 'Deploy finished' })
  assert.deepEqual(channelWebhookContent({ kind: 'json', value: { content: 'Discord style' } }),
    { kind: 'content', content: 'Discord style' })
  assert.deepEqual(channelWebhookContent({ kind: 'json', value: { title: 'CPU high', message: 'web-1 at 97%' } }),
    { kind: 'content', content: '**CPU high**\n\nweb-1 at 97%' })
  assert.deepEqual(channelWebhookContent({ kind: 'json', value: { title: 'Only a title' } }),
    { kind: 'content', content: 'Only a title' })
  assert.deepEqual(channelWebhookContent({ kind: 'text', value: '  plain text alert \n' }),
    { kind: 'content', content: 'plain text alert' })
  assert.deepEqual(channelWebhookContent({ kind: 'json', value: 'a JSON string' }),
    { kind: 'content', content: 'a JSON string' })
})

test('a body with no known field is shown as its JSON, fenced so it stays text', () => {
  const result = channelWebhookContent({ kind: 'json', value: { status: 'firing', note: 'a ``` fence' } })
  assert.equal(result.kind, 'content')
  if (result.kind !== 'content') return
  assert.ok(result.content.startsWith('```json\n'))
  assert.ok(result.content.endsWith('\n```'))
  assert.equal(result.content.split('```').length, 3, 'only the opening and closing fences remain')
})

test('nothing to show is refused, and a long body is cut to one message', () => {
  for (const value of [{}, [], null, 42, true, { text: '   ' }]) {
    assert.deepEqual(channelWebhookContent({ kind: 'json', value }), { kind: 'empty' }, JSON.stringify(value))
  }
  assert.deepEqual(channelWebhookContent({ kind: 'text', value: ' \n ' }), { kind: 'empty' })
  const long = channelWebhookContent({ kind: 'text', value: 'x'.repeat(CHANNEL_WEBHOOK_CONTENT_MAX * 2) })
  assert.equal(long.kind === 'content' && long.content.length, CHANNEL_WEBHOOK_CONTENT_MAX)
  const longJson = channelWebhookContent({ kind: 'json', value: { data: 'y'.repeat(CHANNEL_WEBHOOK_CONTENT_MAX) } })
  assert.ok(longJson.kind === 'content' && longJson.content.length <= CHANNEL_WEBHOOK_CONTENT_MAX)
  assert.ok(longJson.kind === 'content' && longJson.content.endsWith('\n```'))
})

test('a credential in an alert is masked before anyone in the channel sees it', () => {
  const secret = 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'
  const result = channelWebhookContent({ kind: 'json', value: { text: `token leaked: ${secret}` } })
  assert.ok(result.kind === 'content' && !result.content.includes(secret))
})

test('the intake has its own address bucket and its token never reaches a log line', () => {
  assert.equal(resolveGlobalRateLimitBucket({
    isPublic: true, method: 'POST', routePath: '/api/channel-webhooks/:token',
  }), 'channelWebhookIp')
  const redacted = redactRequestLogUrl('/api/channel-webhooks/nwh_synthetic-secret?x=1')
  assert.equal(redacted, '/api/channel-webhooks/[REDACTED]?x=1')
})

const TOKEN = `nwh_${'A'.repeat(43)}`
const WEBHOOK_ID = '00000000-0000-4000-8000-0000000000a1'
const CHANNEL_ID = '00000000-0000-4000-8000-0000000000c1'
const THREAD_ID = '00000000-0000-4000-8000-0000000000d1'

type Fixture = {
  archived?: boolean
  guard?: () => Promise<{ allowed: true } | { allowed: false; retryAfterSeconds: number }>
}

const makeIntakeApp = (fixture: Fixture = {}) => {
  const messages = new Map<string, { content: string; metadata: unknown; role: string; threadId: string }>()
  const lookups: string[] = []
  const published: unknown[] = []
  const lastUsedWrites: unknown[] = []
  const guarded: Array<{ accountIdentity: string | null }> = []
  const tx = {
    message: {
      create: async ({ data }: { data: { id: string; content: string; metadata: unknown; role: string; threadId: string } }) => {
        if (messages.has(data.id)) {
          throw new Prisma.PrismaClientKnownRequestError('duplicate', { clientVersion: 'test', code: 'P2002' })
        }
        messages.set(data.id, data)
        return { ...data, agentId: null, userId: null, reactions: [], basisScopes: [] }
      },
    },
  }
  const prisma = {
    $transaction: async (run: (client: typeof tx) => Promise<unknown>) => run(tx),
    channelWebhook: {
      findUnique: async ({ where }: { where: { tokenHash: string } }) => {
        lookups.push(where.tokenHash)
        if (where.tokenHash !== hashChannelWebhookToken(TOKEN)) return null
        return {
          id: WEBHOOK_ID,
          name: 'Sentry',
          channel: {
            archivedAt: fixture.archived ? new Date() : null,
            deletedAt: null,
            id: CHANNEL_ID,
            organizationId: '00000000-0000-4000-8000-0000000000e1',
            systemChannelType: null,
            visibility: 'public',
          },
        }
      },
      updateMany: async (args: unknown) => { lastUsedWrites.push(args); return { count: 1 } },
    },
    thread: { findFirst: async () => ({ id: THREAD_ID }) },
  } as unknown as PrismaClient

  const app = Fastify({ logger: false })
  registerRawBodyJsonParser(app)
  registerChannelWebhookRoutes(app, {
    buildChannelRealtimeScopes: () => [],
    config: { api: { rateLimit: { channelWebhookHook: { max: 60, windowMs: 60_000 } } } },
    prisma,
    rateLimiter: {
      guard: async (input: { accountIdentity: string | null }) => {
        guarded.push({ accountIdentity: input.accountIdentity })
        return fixture.guard ? fixture.guard() : { allowed: true }
      },
    },
    readFirstHeader: (request: { headers: Record<string, unknown> }, names: string[]) => {
      for (const name of names) {
        const value = request.headers[name]
        if (typeof value === 'string' && value) return value
      }
      return undefined
    },
    realtimeHub: { publishWs: async (_scopes: unknown, input: unknown) => { published.push(input) } },
    requireActorContext: () => null,
  } as unknown as RouteDeps)
  return { app, guarded, lastUsedWrites, lookups, messages, published }
}

test('an address that is not a webhook token is refused without a lookup', async () => {
  const { app, lookups } = makeIntakeApp()
  const malformed = await app.inject({ method: 'POST', url: '/api/channel-webhooks/not-a-token',
    payload: { text: 'hi' } })
  assert.equal(malformed.statusCode, 404)
  assert.deepEqual(lookups, [])
  const unknown = await app.inject({ method: 'POST', url: `/api/channel-webhooks/nwh_${'B'.repeat(43)}`,
    payload: { text: 'hi' } })
  assert.equal(unknown.statusCode, 404)
  assert.equal(lookups.length, 1)
  assert.notEqual(lookups[0], `nwh_${'B'.repeat(43)}`, 'only the hash is ever looked up')
})

test('a webhook posts one message as itself, and a retried delivery posts once', async () => {
  const { app, guarded, lastUsedWrites, messages, published } = makeIntakeApp()
  const send = () => app.inject({
    headers: { 'idempotency-key': 'delivery-1' },
    method: 'POST',
    payload: { text: 'Build #42 failed' },
    url: `/api/channel-webhooks/${TOKEN}`,
  })
  const first = await send()
  assert.equal(first.statusCode, 200)
  assert.equal(first.json().data.duplicate, false)
  const second = await send()
  assert.equal(second.statusCode, 200)
  assert.equal(second.json().data.duplicate, true)
  assert.equal(second.json().data.messageId, first.json().data.messageId)
  assert.equal(messages.size, 1)
  const [message] = [...messages.values()]
  assert.equal(message?.content, 'Build #42 failed')
  assert.equal(message?.role, 'user')
  assert.deepEqual(message?.metadata, { channelWebhook: { webhookId: WEBHOOK_ID, name: 'Sentry' } })
  assert.equal(published.length, 1, 'only the delivery that wrote a message announces one')
  assert.equal(lastUsedWrites.length, 1)
  assert.deepEqual(guarded, [{ accountIdentity: WEBHOOK_ID }, { accountIdentity: WEBHOOK_ID }])

  const plain = await app.inject({ headers: { 'content-type': 'text/plain' }, method: 'POST',
    payload: 'Disk almost full', url: `/api/channel-webhooks/${TOKEN}` })
  assert.equal(plain.statusCode, 200)
  assert.equal(messages.size, 2, 'without a delivery key every request posts')
})

test('an archived channel, an empty body and a busy webhook are each refused', async () => {
  const archived = makeIntakeApp({ archived: true })
  const gone = await archived.app.inject({ method: 'POST', payload: { text: 'hi' },
    url: `/api/channel-webhooks/${TOKEN}` })
  assert.equal(gone.statusCode, 410)
  assert.equal(archived.messages.size, 0)

  const empty = makeIntakeApp()
  const nothing = await empty.app.inject({ method: 'POST', payload: {}, url: `/api/channel-webhooks/${TOKEN}` })
  assert.equal(nothing.statusCode, 400)
  assert.equal(nothing.json().error.code, 'CHANNEL_WEBHOOK_EMPTY')

  const busy = makeIntakeApp({ guard: async () => ({ allowed: false, retryAfterSeconds: 30 }) })
  const limited = await busy.app.inject({ method: 'POST', payload: { text: 'hi' },
    url: `/api/channel-webhooks/${TOKEN}` })
  assert.equal(limited.statusCode, 429)
  assert.equal(limited.headers['retry-after'], '30')
  assert.equal(busy.messages.size, 0)
})
