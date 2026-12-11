import assert from 'node:assert/strict'
import test from 'node:test'

import type { Prisma } from '@prisma/client'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { prepareLocalFixtureActor } from '../local-human-authority.fixture.js'
import {
  encodeHistoryCursor,
  MESSAGE_HISTORY_DEFAULT_LIMIT,
  MESSAGE_HISTORY_MAX_LIMIT,
  parseHistoryCursor,
  runMessageHistoryTool,
} from './message-history.js'

const ORGANIZATION_ID = '00000000-0000-4000-8000-000000000001'
const CHANNEL_ID = '00000000-0000-4000-8000-000000000002'
const OTHER_CHANNEL_ID = '00000000-0000-4000-8000-000000000099'
const AGENT_ID = '00000000-0000-4000-8000-000000000005'
const THREAD_ID = '00000000-0000-4000-8000-000000000008'
const AUTHOR_ID = '00000000-0000-4000-8000-000000000003'
const RUN_ID = '00000000-0000-4000-8000-000000000007'
/** The page read every fixture run makes: the room, as the person behind the run. */
const PAGE = { reader: `person:${AUTHOR_ID}`, channelId: CHANNEL_ID, threadId: null, mine: false }

const messageId = (index: number): string =>
  `00000000-0000-4000-8000-${String(1000 + index).padStart(12, '0')}`

const row = (index: number, overrides: Record<string, unknown> = {}) => ({
  agent_id: AGENT_ID,
  author_name: 'Morning Joke',
  channel_id: CHANNEL_ID,
  channel_label: 'random',
  channel_visibility: 'public',
  content: `Joke number ${index}`,
  created_at: new Date(Date.UTC(2026, 8, 27, 12, 0, 0) - index * 60_000),
  id: messageId(index),
  metadata: {},
  on_behalf_of_user_id: null,
  role: 'assistant',
  root_message_id: null,
  thread_id: THREAD_ID,
  user_id: null,
  ...overrides,
})

const makeContext = async (rows: ReturnType<typeof row>[]) => {
  const queries: Prisma.Sql[] = []
  const recorded: Array<{ scopeId: string; scopeType: string }> = []
  const privateSources: unknown[] = []
  const context = {
    agentId: AGENT_ID,
    agentKind: 'shared',
    run: { id: RUN_ID, threadId: THREAD_ID },
    actorContext: {
      actionContext: { effectiveUserId: AUTHOR_ID, requestId: 'message-history-fixture' },
      actor: { actorId: AUTHOR_ID, actorType: 'user', roles: ['member'] },
      tenant: { organizationId: ORGANIZATION_ID, teamId: 'team-1' },
    },
    channel: { id: CHANNEL_ID, organizationId: ORGANIZATION_ID, owningTeamId: 'team-1', systemChannelType: null },
    consumedSources: {
      add: (scope: { scopeId: string; scopeType: string }) => { recorded.push(scope) },
      addPrivateConversationSource: (source: unknown) => { privateSources.push(source) },
    },
    memoryCaptureConfig: {
      pool: {
        query: async (sql: string) => {
          if (sql.includes('FROM channels c')) {
            return { rowCount: 1, rows: [{ id: CHANNEL_ID, projectId: null, teamId: null }] }
          }
          if (sql.includes('FROM agents')) {
            return { rowCount: 1, rows: [{ projectId: null, teamId: null }] }
          }
          if (sql.includes('FROM organization_members')) {
            return { rowCount: 1, rows: [{}] }
          }
          return { rowCount: 0, rows: [] }
        },
      },
    },
    prisma: {
      $queryRaw: async (query: Prisma.Sql) => {
        queries.push(query)
        return rows
      },
      // The room's one thread, and its agent visible to the person reading.
      agent: { count: async () => 1, findMany: async () => [] },
      thread: {
        findMany: async () => [{ id: THREAD_ID, channelId: CHANNEL_ID, agentId: null, agent: null }],
        // No agent's conversation in the room, and no mailbox the person reads.
        groupBy: async () => [],
      },
      agentMailbox: { findMany: async () => [] },
      channel: {
        findFirst: async () => null,
        // The team intersection over the reachable rooms: all in this run's team.
        findMany: async (args?: { where?: { id?: { in?: string[] } } }) =>
          (args?.where?.id?.in ?? []).map((id) => ({ id })),
      },
      channelMember: { findMany: async () => [] },
      messageDisclosureSource: { findMany: async () => [] },
      organization: { findUnique: async () => ({ externalOrgId: null }) },
      organizationMember: {
        findFirst: async () => ({ id: 'membership' }),
        findUnique: async () => ({ role: 'member', deactivatedAt: null }),
      },
      user: { findUnique: async () => ({ uoaSub: null }) },
      team: { findFirst: async () => ({ externalOrgId: null, externalTeamId: null, systemManaged: false }) },
      productAccountLink: { findUnique: async () => null },
      projectMember: { findMany: async () => [] },
      teamMember: { findMany: async () => [] },
    },
  } as unknown as BuiltinToolRuntimeContext
  context.actorContext = await prepareLocalFixtureActor(context.prisma, context.actorContext)
  return { context, privateSources, queries, recorded }
}

test('a cursor round-trips, and anything else is refused', () => {
  const first = row(1)
  const cursor = parseHistoryCursor(RUN_ID, PAGE, encodeHistoryCursor(RUN_ID, PAGE, first))
  assert.equal(cursor.id, first.id)
  assert.equal(cursor.createdAt.getTime(), first.created_at.getTime())

  // The old plain form, and anything else that was not sealed by this tool.
  for (const bad of ['', 'yesterday', `2026-09-27T12:00:00.000Z|${first.id}`, 'mh1.', 'mh1.AAAA',
    `${encodeHistoryCursor(RUN_ID, PAGE, first)}x`]) {
    assert.throws(() => parseHistoryCursor(RUN_ID, PAGE, bad), /nextBefore/)
  }
})

test('a cursor replayed into another run, reader, room, thread or read is refused', () => {
  const sealed = encodeHistoryCursor(RUN_ID, PAGE, row(1))
  const replays = {
    'another run': () => parseHistoryCursor('00000000-0000-4000-8000-000000000077', PAGE, sealed),
    'another reader': () => parseHistoryCursor(RUN_ID, { ...PAGE, reader: `agent:${AGENT_ID}` }, sealed),
    'another room': () => parseHistoryCursor(RUN_ID, { ...PAGE, channelId: OTHER_CHANNEL_ID }, sealed),
    'one thread of the room': () => parseHistoryCursor(RUN_ID, { ...PAGE, threadId: THREAD_ID }, sealed),
    'only the agent\'s own messages': () => parseHistoryCursor(RUN_ID, { ...PAGE, mine: true }, sealed),
  }
  for (const [label, replay] of Object.entries(replays)) assert.throws(replay, /nextBefore/, label)
})

test('with no channel named, the read is of the run\'s own conversation', async () => {
  const { context, queries } = await makeContext([row(1), row(2)])

  const result = await runMessageHistoryTool(context, {})

  assert.match(result.outputPreview, /^Messages in #random, newest first \(2\)/)
  assert.match(result.outputPreview, /Morning Joke \(you\)/)
  assert.match(result.outputPreview, /Joke number 1\n/)
  assert.match(result.outputPreview, /No earlier messages\.$/)
  assert.ok(queries[0]?.values.includes(CHANNEL_ID))
  // One row past the page is asked for, to know whether a cursor is owed.
  assert.ok(queries[0]?.values.includes(MESSAGE_HISTORY_DEFAULT_LIMIT + 1))
})

test('a full page ends with the cursor for the page before it', async () => {
  const rows = [row(1), row(2), row(3)]
  const { context } = await makeContext(rows)

  const result = await runMessageHistoryTool(context, { limit: 2 })

  assert.match(result.outputPreview, /newest first \(2\)/)
  assert.doesNotMatch(result.outputPreview, /Joke number 3/)
  const sealed = /nextBefore=(\S+)$/.exec(result.outputPreview)?.[1] ?? ''
  assert.deepEqual(parseHistoryCursor(RUN_ID, PAGE, sealed), { createdAt: rows[1]!.created_at, id: rows[1]!.id })
})

test('the limit is clamped and `mine` and `before` reach the query', async () => {
  const { context, queries } = await makeContext([])
  const cursor = encodeHistoryCursor(RUN_ID, { ...PAGE, mine: true }, row(7))

  const result = await runMessageHistoryTool(context, { before: cursor, limit: 5_000, mine: true })

  assert.equal(result.outputPreview, 'No earlier messages.')
  const query = queries[0]
  assert.ok(query)
  assert.ok(query.values.includes(MESSAGE_HISTORY_MAX_LIMIT + 1))
  assert.ok(query.values.includes(AGENT_ID))
  assert.ok(query.values.includes(messageId(7)))
  assert.match(query.sql, /m\."agent_id" = /)
  assert.match(query.sql, /\(m\."created_at", m\."id"\) < /)
})

test('a conversation the run cannot read is refused before any query', async () => {
  const { context, queries } = await makeContext([row(1)])

  const result = await runMessageHistoryTool(context, { channelId: OTHER_CHANNEL_ID })

  assert.equal(result.outputPreview, 'That conversation is not one you can read.')
  assert.equal(queries.length, 0)
})

test('only unrestricted, undeleted messages are read', async () => {
  const { context, queries } = await makeContext([row(1)])

  await runMessageHistoryTool(context, {})

  assert.match(queries[0]?.sql ?? '', /m\."deleted_at" IS NULL/)
  assert.match(queries[0]?.sql ?? '', /message_basis_scopes/)
  assert.match(queries[0]?.sql ?? '', /m\."role" <> 'system'/)
})

test('reading a private conversation stamps the run; a public one does not', async () => {
  const open = await makeContext([row(1)])
  await runMessageHistoryTool(open.context, {})
  assert.deepEqual(open.recorded, [])
  assert.deepEqual(open.privateSources, [])

  const closed = await makeContext([row(1, { channel_visibility: 'private', user_id: AUTHOR_ID, agent_id: null })])
  await runMessageHistoryTool(closed.context, {})
  assert.deepEqual(closed.recorded, [{ scopeId: CHANNEL_ID, scopeType: 'channel' }])
  assert.equal(closed.privateSources.length, 1)
})

test('a long message is cut, and a reply is marked as one', async () => {
  const { context } = await makeContext([
    row(1, { content: `${'word '.repeat(400)}end`, root_message_id: messageId(50) }),
  ])

  const result = await runMessageHistoryTool(context, {})

  assert.match(result.outputPreview, /in a reply thread/)
  assert.match(result.outputPreview, /…/)
  assert.doesNotMatch(result.outputPreview, /end\n/)
})
