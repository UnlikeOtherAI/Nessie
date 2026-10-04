import assert from 'node:assert/strict'
import test from 'node:test'

import { getGoogleCapability, parseOrganizationId } from '@nessie/schemas'
import { GmailDraftError } from '@nessie/team-admin'

import { createConsumedSourceSink } from '../execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { runCalendarEventsListTool } from './calendar-tools.js'
import { runContactsSearchTool } from './gmail-organise-tools.js'
import { runGmailSearchTool, runGmailThreadReadTool } from './gmail-tools.js'
import { explainGoogleFailure } from './google-access.js'

/**
 * A Google tool that meets a person with no usable Google connection must
 * answer with a card, never "Google request failed.". The card is addressed to
 * its owner, so it lands only where they alone read: beside the reply in their
 * own assistant DM, and otherwise in their own Personal Assistant conversation
 * — never in a shared room. The read tools run for real here, through the
 * credential coordinator and the message writes, over a fake Prisma.
 */

const ORGANIZATION = '11111111-1111-4111-8111-111111111111'
const USER = '22222222-2222-4222-8222-222222222222'
const AGENT = '33333333-3333-4333-8333-333333333333'
const CHANNEL = '44444444-4444-4444-8444-444444444444'
const THREAD = '55555555-5555-4555-8555-555555555555'
const CARD_MESSAGE = '66666666-6666-4666-8666-666666666666'
const CONNECTION = '77777777-7777-4777-8777-777777777777'
const PROJECT = '88888888-8888-4888-8888-888888888888'
const TEAM = '99999999-9999-4999-8999-999999999999'
const OWNER_SCOPE = { scopeId: USER, scopeType: 'user' }
const HOME = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const HOME_THREAD = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const ASSISTANT = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'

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

/** Where the run replies: a shared project room, or the owner's own assistant DM. */
const SHARED_ROOM = {
  dmKey: null,
  soleReaderUserId: null,
  systemChannelType: null,
  visibility: 'public',
}
const OWNERS_ASSISTANT_DM = {
  dmKey: `pa:${ORGANIZATION}:${USER}`,
  soleReaderUserId: USER,
  systemChannelType: 'personal_assistant',
  visibility: 'private',
}

const makeContext = (
  connections: Connection[],
  destination: typeof SHARED_ROOM | typeof OWNERS_ASSISTANT_DM = SHARED_ROOM,
  {
    withRunContext = true,
    /** The owner's own Personal Assistant conversation, and who is in it. */
    ownersHomeMembers = [USER] as string[] | null,
  } = {},
) => {
  const sink = createConsumedSourceSink()
  const cards: Array<{ content: unknown; metadata: unknown }> = []
  const homeCards: Array<{ agentId: unknown; content: unknown; metadata: unknown; threadId: unknown }> = []
  const cardBasis: Array<{ messageId: string; scopeId: string; scopeType: string }> = []
  const published: Array<{ data: Record<string, unknown>; event: string; scopes: unknown }> = []
  // The message and its basis exist only inside the transaction, so a card
  // written outside it, or stamped in a second write, fails here.
  type CardRow = { content: string; metadata: unknown; role: string; threadId: string }
  const transaction = {
    message: {
      create: async ({ data }: { data: CardRow }) => {
        cards.push({ content: data.content, metadata: data.metadata })
        return { ...data, createdAt: new Date(), id: CARD_MESSAGE }
      },
    },
    messageBasisScope: {
      createMany: async ({ data }: { data: Array<{ messageId: string; scopeId: string; scopeType: string }> }) => {
        cardBasis.push(...data)
        return { count: data.length }
      },
    },
    runBasisScope: { createMany: async ({ data }: { data: unknown[] }) => ({ count: data.length }) },
  }
  const prisma = {
    $transaction: async <T>(work: (tx: typeof transaction) => Promise<T>) => work(transaction),
    channel: {
      findFirst: async () => ownersHomeMembers === null ? null : {
        agentBindings: [{ agentId: ASSISTANT }],
        id: HOME,
        members: ownersHomeMembers.map((userId) => ({ userId })),
        systemChannelType: 'personal_assistant',
      },
    },
    thread: { findFirst: async () => ({ id: HOME_THREAD }) },
    // A card outside the run's own room is a plain write into the owner's
    // conversation, never the run's stamped reply write.
    message: {
      create: async ({ data }: { data: (typeof homeCards)[number] }) => {
        const { agentId, content, metadata, threadId } = data
        homeCards.push({ agentId, content, metadata, threadId })
        return { id: CARD_MESSAGE }
      },
    },
    commsConnection: {
      findMany: async () => connections,
      findUnique: async ({ where }: { where: { id: string } }) => {
        const connection = connections.find((entry) => entry.id === where.id)
        return connection ? withoutCredential(connection) : null
      },
    },
  }
  const channel = {
    dmKey: destination.dmKey,
    id: CHANNEL,
    organizationId: ORGANIZATION,
    projectId: PROJECT,
    systemChannelType: destination.systemChannelType,
    teamId: TEAM,
    visibility: destination.visibility,
  }
  const run = { id: 'run-1', messageId: 'message-1', principalUserId: null, threadId: THREAD }
  const context = {
    agentId: AGENT,
    agentKind: 'personal_assistant',
    actorContext: {
      actor: { actorId: USER, actorType: 'user', roles: [] },
      actionContext: { effectiveUserId: USER, purpose: 'chat', requestId: 'test' },
      tenant: { organizationId: parseOrganizationId(ORGANIZATION) },
    },
    channel: { id: CHANNEL, organizationId: parseOrganizationId(ORGANIZATION) },
    consumedSources: sink,
    prisma,
    realtimeTransport: {
      publishWs: async (scopes: unknown, input: { data: Record<string, unknown>; event: string }) => {
        published.push({ data: input.data, event: input.event, scopes })
      },
    },
    run,
    ...(withRunContext ? {
      runContext: {
        agent: { agentKind: 'personal_assistant', id: AGENT, name: 'Docs', systemSlug: null },
        boundAgentIds: [AGENT],
        channel,
        consumedSources: sink,
        emailMailboxId: null,
        replyRootMessageId: null,
        run,
        soleReaderUserId: destination.soleReaderUserId,
      },
    } : {}),
    toolCallId: null,
  } as unknown as BuiltinToolRuntimeContext
  return { cardBasis, cards, consumed: () => sink.list(), context, homeCards, published }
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
    ask: 'read your email',
    capabilityId: 'gmail.read',
    read: (context: BuiltinToolRuntimeContext) => runGmailSearchTool(context, { query: 'from:jana' }),
  },
  {
    ask: 'read your calendar',
    capabilityId: 'calendar.read',
    read: (context: BuiltinToolRuntimeContext) => runCalendarEventsListTool(context, {}),
  },
  {
    ask: 'look up your contacts',
    capabilityId: 'contacts.read',
    read: (context: BuiltinToolRuntimeContext) => runContactsSearchTool(context, { query: 'Jana' }),
  },
] as const

const PRIVATELY = 'That happens privately: I have put a Connect Google button in your conversation with your '
  + 'Personal Assistant. Do it there, then ask me again here.'

for (const { ask, capabilityId, read } of READS_WITH_NO_CONNECTION) {
  test(`a ${capabilityId} read with no Google account in a shared room sends the card to the owner's own conversation`, () => withAuthSecret(async () => {
    const { cardBasis, cards, consumed, context, homeCards, published } = makeContext([])

    const message = await rejectionOf(read(context))

    assert.equal(message, `Connect your Google account so I can ${ask}. ${PRIVATELY}`)
    assert.deepEqual(cards, [], 'nothing is written into the shared room')
    assert.deepEqual(cardBasis, [])
    assert.deepEqual(homeCards, [{
      agentId: ASSISTANT,
      content: `Connect your Google account so Docs can ${ask}.`,
      metadata: { card: { kind: 'google_scope_request', capabilityId, remedy: 'connect' } },
      threadId: HOME_THREAD,
    }])
    // The words still name the owner's missing account.
    assert.deepEqual(consumed(), [OWNER_SCOPE])
    assert.deepEqual(published.map(({ data, event, scopes }) => [event, data.messageId, data.restricted, scopes]), [
      ['message.new', CARD_MESSAGE, undefined, [{ channelId: HOME, kind: 'channel' }]],
    ])
  }))
}

test('a connection whose credential row is gone asks to connect again', () => withAuthSecret(async () => {
  const { context, homeCards } = makeContext([connectionWith(getGoogleCapability('gmail.read').scopes)])

  const message = await rejectionOf(runGmailThreadReadTool(context, { threadId: 'gmail-thread-1' }))

  assert.match(message, /^Connect your Google account so I can read your email\./)
  assert.deepEqual(homeCards.map(({ metadata }) => metadata), [
    { card: { kind: 'google_scope_request', capabilityId: 'gmail.read', remedy: 'connect' } },
  ])
}))

test('an account without the scope is still asked for the permission', () => withAuthSecret(async () => {
  const { cards, consumed, context, homeCards } = makeContext([connectionWith([])])

  const message = await rejectionOf(runGmailSearchTool(context, {}))

  assert.equal(
    message,
    'I need permission to read your email before I can do that. That happens privately: I have put a button '
      + 'to your Google settings in your conversation with your Personal Assistant. Do it there, then ask me again here.',
  )
  assert.deepEqual(cards, [])
  assert.deepEqual(homeCards.map(({ content, metadata }) => [content, metadata]), [[
    'Docs needs permission to read your email.',
    { card: { kind: 'google_scope_request', capabilityId: 'gmail.read', remedy: 'grant' } },
  ]])
  assert.deepEqual(consumed(), [OWNER_SCOPE])
}))

test('with no conversation the owner alone reads, no card is posted anywhere', () => withAuthSecret(async () => {
  for (const ownersHomeMembers of [null, [USER, 'someone-else']]) {
    const { cards, context, homeCards, published } = makeContext([], SHARED_ROOM, { ownersHomeMembers })

    const message = await rejectionOf(runGmailSearchTool(context, {}))

    assert.equal(message, 'Connect your Google account so I can read your email. That happens privately: '
      + 'open /settings/google to connect it, then ask me again here.')
    assert.deepEqual(cards, [])
    assert.deepEqual(homeCards, [])
    assert.deepEqual(published, [])
  }
}))

test('in the owner\'s own assistant DM the card restricts nothing', () => withAuthSecret(async () => {
  const { cardBasis, cards, context, published } = makeContext([], OWNERS_ASSISTANT_DM)

  await rejectionOf(runGmailSearchTool(context, {}))

  assert.equal(cards.length, 1)
  assert.deepEqual(cardBasis, [])
  assert.deepEqual(published.map(({ data, scopes }) => [data.restricted, data.contentPreview, scopes]), [[
    undefined,
    'Connect your Google account so I can read your email.',
    [{ channelId: CHANNEL, kind: 'channel' }],
  ]])
}))

test('without the run context no card is written, and the words say where to go', () => withAuthSecret(async () => {
  const { cards, context, published } = makeContext([], SHARED_ROOM, { withRunContext: false })

  const message = await rejectionOf(runGmailSearchTool(context, {}))

  assert.equal(message, 'Connect your Google account so I can read your email. Open /settings/google to connect it.')
  assert.deepEqual(cards, [])
  assert.deepEqual(published, [])
}))

test('a draft with no Google account asks to connect, like a read', async () => {
  const { context, homeCards } = makeContext([])

  const message = await rejectionOf(
    explainGoogleFailure(context, 'gmail.compose', USER, new GmailDraftError('GOOGLE_NOT_CONNECTED')),
  )

  assert.match(message, /^Connect your Google account so I can write drafts and send email as you\./)
  assert.deepEqual(homeCards.map(({ metadata }) => metadata), [
    { card: { kind: 'google_scope_request', capabilityId: 'gmail.compose', remedy: 'connect' } },
  ])
})
