import assert from 'node:assert/strict'
import test from 'node:test'

import { getGoogleCapability, parseOrganizationId } from '@nessie/schemas'
import { GmailDraftError } from '@nessie/team-admin'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { runCalendarEventsListTool } from './calendar-tools.js'
import { runContactsSearchTool } from './gmail-organise-tools.js'
import { runGmailSearchTool, runGmailThreadReadTool } from './gmail-tools.js'
import { explainGoogleFailure } from './google-access.js'

/**
 * A Google tool that meets a person with no usable Google connection must
 * answer with the in-chat card, never "Google request failed.". The read tools
 * run for real here, through the credential coordinator, over a fake Prisma.
 */

const ORGANIZATION = '11111111-1111-4111-8111-111111111111'
const USER = '22222222-2222-4222-8222-222222222222'
const AGENT = '33333333-3333-4333-8333-333333333333'
const CHANNEL = '44444444-4444-4444-8444-444444444444'
const THREAD = '55555555-5555-4555-8555-555555555555'
const CARD_MESSAGE = '66666666-6666-4666-8666-666666666666'
const CONNECTION = '77777777-7777-4777-8777-777777777777'

type Connection = {
  disabledCapabilities: string[]
  grantedScopes: readonly string[]
  id: string
  status: string
}

const connectionWith = (grantedScopes: readonly string[]): Connection => ({
  disabledCapabilities: [],
  grantedScopes,
  id: CONNECTION,
  status: 'active',
})

/** A connection row as the coordinator loads it, with its credential row gone. */
const withoutCredential = (connection: Connection) => ({
  ...connection,
  credential: null,
  externalTenantId: null,
  externalUserId: 'person@example.com',
  organizationId: ORGANIZATION,
  ownerUserId: USER,
  provider: 'google',
})

const makeContext = (connections: Connection[]) => {
  const consumed: Array<{ scopeId: string; scopeType: string }> = []
  const cards: Array<{ content: unknown; metadata: unknown }> = []
  const published: Array<{ data: Record<string, unknown>; event: string }> = []
  const prisma = {
    commsConnection: {
      findMany: async () => connections,
      findUnique: async ({ where }: { where: { id: string } }) => {
        const connection = connections.find((entry) => entry.id === where.id)
        return connection ? withoutCredential(connection) : null
      },
    },
    message: {
      create: async ({ data }: { data: { content: unknown; metadata: unknown } }) => {
        cards.push({ content: data.content, metadata: data.metadata })
        return { id: CARD_MESSAGE }
      },
    },
    thread: {
      findUnique: async () => ({ channel: { id: CHANNEL, systemChannelType: null } }),
    },
  }
  const context = {
    agentId: AGENT,
    agentKind: 'personal_assistant',
    actorContext: {
      actor: { actorId: USER, actorType: 'user', roles: [] },
      actionContext: { effectiveUserId: USER, purpose: 'chat', requestId: 'test' },
      tenant: { organizationId: parseOrganizationId(ORGANIZATION) },
    },
    channel: { id: CHANNEL, organizationId: parseOrganizationId(ORGANIZATION) },
    consumedSources: {
      add: (source: { scopeId: string; scopeType: string }) => consumed.push(source),
    },
    prisma,
    realtimeTransport: {
      publishWs: async (_scopes: unknown, input: { data: Record<string, unknown>; event: string }) => {
        published.push({ data: input.data, event: input.event })
      },
    },
    run: { id: 'run-1', messageId: 'message-1', threadId: THREAD },
    toolCallId: null,
  } as unknown as BuiltinToolRuntimeContext
  return { cards, consumed, context, published }
}

// The coordinator resolves the worker's at-rest key ring before it reads
// anything; without a secret that throws and every case would test that instead.
const withAuthSecret = async (work: () => Promise<void>) => {
  const original = process.env.NESSIE_AUTH_SECRET
  process.env.NESSIE_AUTH_SECRET = 'google-access-test-secret'
  try {
    await work()
  } finally {
    if (original === undefined) delete process.env.NESSIE_AUTH_SECRET
    else process.env.NESSIE_AUTH_SECRET = original
  }
}

const rejectionOf = async (call: Promise<unknown>): Promise<string> => {
  try {
    await call
  } catch (error) {
    assert.ok(error instanceof Error)
    return error.message
  }
  assert.fail('the tool should have refused')
}

const READS_WITH_NO_CONNECTION = [
  {
    capabilityId: 'gmail.read',
    read: (context: BuiltinToolRuntimeContext) => runGmailSearchTool(context, { query: 'from:jana' }),
    words: 'Connect your Google account so I can read your email.',
  },
  {
    capabilityId: 'calendar.read',
    read: (context: BuiltinToolRuntimeContext) => runCalendarEventsListTool(context, {}),
    words: 'Connect your Google account so I can read your calendar.',
  },
  {
    capabilityId: 'contacts.read',
    read: (context: BuiltinToolRuntimeContext) => runContactsSearchTool(context, { query: 'Jana' }),
    words: 'Connect your Google account so I can look up your contacts.',
  },
] as const

for (const { capabilityId, read, words } of READS_WITH_NO_CONNECTION) {
  test(`a ${capabilityId} read with no Google account posts the connect card`, () => withAuthSecret(async () => {
    const { cards, consumed, context, published } = makeContext([])

    const message = await rejectionOf(read(context))

    assert.equal(message, `${words} I have put a Connect Google button in the chat.`)
    assert.deepEqual(cards, [{
      content: words,
      metadata: { card: { kind: 'google_scope_request', capabilityId, remedy: 'connect' } },
    }])
    assert.deepEqual(published.map(({ data, event }) => [event, data.messageId, data.contentPreview]), [
      ['message.new', CARD_MESSAGE, words],
    ])
    // Nothing was read, but the reply that follows names the owner's missing
    // account, so it is restricted to them like any other Google answer.
    assert.deepEqual(consumed, [{ scopeId: USER, scopeType: 'user' }])
  }))
}

test('a connection whose credential row is gone asks to connect again', () => withAuthSecret(async () => {
  const { cards, context } = makeContext([connectionWith(getGoogleCapability('gmail.read').scopes)])

  const message = await rejectionOf(runGmailThreadReadTool(context, { threadId: 'gmail-thread-1' }))

  assert.match(message, /^Connect your Google account so I can read your email\./)
  assert.deepEqual(cards.map(({ metadata }) => metadata), [
    { card: { kind: 'google_scope_request', capabilityId: 'gmail.read', remedy: 'connect' } },
  ])
}))

test('an account without the scope is still asked for the permission', () => withAuthSecret(async () => {
  const { cards, consumed, context } = makeContext([connectionWith([])])

  const message = await rejectionOf(runGmailSearchTool(context, {}))

  assert.equal(
    message,
    'I need permission to read your email before I can do that. '
      + 'I have put a button to your Google settings in the chat.',
  )
  assert.deepEqual(cards.map(({ metadata }) => metadata), [
    { card: { kind: 'google_scope_request', capabilityId: 'gmail.read', remedy: 'grant' } },
  ])
  assert.deepEqual(consumed, [{ scopeId: USER, scopeType: 'user' }])
}))

test('a draft with no Google account asks to connect, like a read', async () => {
  const { cards, context } = makeContext([])

  const message = await rejectionOf(
    explainGoogleFailure(context, 'gmail.compose', USER, new GmailDraftError('GOOGLE_NOT_CONNECTED')),
  )

  assert.match(message, /^Connect your Google account so I can write drafts and send email as you\./)
  assert.deepEqual(cards.map(({ metadata }) => metadata), [
    { card: { kind: 'google_scope_request', capabilityId: 'gmail.compose', remedy: 'connect' } },
  ])
})
