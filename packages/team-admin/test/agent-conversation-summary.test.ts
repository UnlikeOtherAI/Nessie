import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { AgentConversationSummarySchema } from '@nessie/schemas'
import { listAgentConversationsForUser, listAgentConversationSummariesForUser } from '../src/agent-conversation-tickets.js'

const id = (n: number) => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`
const input = { agentId: id(1), organizationId: id(2), teamId: id(3), userId: id(4), channelId: id(5), limit: 2 }
const at = new Date('2026-10-15T12:00:00Z')
const rows = [6, 7, 8, 9].map((n) => ({
  id: id(n), agentId: input.agentId, title: `Conversation ${n}`, startedByUserId: input.userId,
  createdAt: at, updatedAt: at,
  metadata: n === 8 ? { taskId: id(20), triggerId: id(21), internal: 'private raw field' }
    : n === 7 ? { pageId: id(22), triggerId: id(23) } : null,
  channel: { id: input.channelId, label: 'CTO', type: 'dm', systemChannelType: null,
    team: { project: { channelRoot: true, name: 'Channels' } }, agentBindings: [] },
}))

const fixture = (visible = true) => {
  const sql: string[] = []
  const selections: unknown[] = []
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findUnique: async () => ({ uoaSub: null }) },
  organizationMember: {
      findFirst: async () => ({ id: id(10) }), findUnique: async () => ({ role: 'member', deactivatedAt: null }),
    },
    agent: { findFirst: async (args: { where: { systemManaged?: boolean } }) =>
      args.where.systemManaged ? null : ({ id: input.agentId, name: 'Director', systemManaged: false,
        bindings: [{ channelId: input.channelId }] }),
      count: async () => visible ? 1 : 0 },
    thread: { findMany: async (args: { select: { metadata?: boolean }; where: { id?: { in: string[] } } }) => {
      if (args.where.id?.in) {
        assert.ok('channel' in args.select, 'page hydration must not re-read thread identity or metadata alone')
        assert.equal(args.select.metadata, true)
      } else assert.equal(args.select.metadata, undefined, 'candidate selection carries keys alone')
      selections.push(args.where)
      // Each participation arm, then the page's own rows by id.
      const ids = args.where.id?.in
      return ids ? rows.filter((row) => ids.includes(row.id)) : rows
    } },
    messageBasisScope: { findMany: async () => [] },
    // What reports into each conversation (`loadSources`): nothing here.
    agentTrigger: { findMany: async () => [] },
    agentConversationBinding: { findMany: async () => [] },
    project: { findMany: async () => [] },
    $queryRaw: async (query: { sql: string; values: unknown[] }) => {
      // The arms' "spoken" probe (`spokenThreadIds`): every thread but the silent id(9).
      // The activity aggregate unnests its threads too; it is answered below.
      if (query.sql.includes('unnest(') && !query.sql.includes('AS last_message_at')) {
        return (query.values[0] as string[]).filter((thread) => thread !== id(9)).map((thread) => ({ id: thread }))
      }
      sql.push(query.sql)
      if (query.sql.includes('AS last_message_at')) return [
        { thread_id: id(6), last_message_at: new Date(at.getTime() - 1000) },
        { thread_id: id(7), last_message_at: at }, { thread_id: id(8), last_message_at: at },
      ]
      if (query.sql.includes('unread_count')) return [{ thread_id: id(8), unread_count: 3n }]
      if (query.sql.includes('m.content AS content')) return [{
        thread_id: id(8), id: id(24), content: 'Sensitive preview', metadata: null, role: 'assistant',
      }]
      if (query.sql.includes('FROM "runs"')) return []
      throw new Error(`Unexpected query: ${query.sql}`)
    },
  } as unknown as PrismaClient
  return { prisma, sql, selections }
}

test('summary shares full reader ordering, cursor, unread and grouping without reading message/run content', async () => {
  const previous = process.env.UOA_DOMAIN
  const config = process.env.UOA_CONFIG_URL
  delete process.env.UOA_DOMAIN
  delete process.env.UOA_CONFIG_URL
  try {
    const summaryFixture = fixture()
    const summary = await listAgentConversationSummariesForUser(summaryFixture.prisma, input)
    const fullFixture = fixture()
    const full = await listAgentConversationsForUser(fullFixture.prisma, input)
    assert.ok(summary && full)
    assert.deepEqual(summary.data, full.data.map((row) => AgentConversationSummarySchema.parse(row)))
    assert.deepEqual(summary.meta, full.meta)
    assert.deepEqual(summaryFixture.selections, fullFixture.selections)
    assert.deepEqual(summary.data.map((row) => row.id), [id(8), id(7)], 'activity ties resume by id; silent empty thread omitted')
    assert.equal(summary.data[0]?.unreadCount, 3)
    assert.equal(summary.data[0]?.channel.label, 'Director')
    assert.equal(summary.data[0]?.title, 'Conversation 8')
    assert.deepEqual(summary.data[0]?.ticket, { taskId: id(20) })
    assert.deepEqual(summary.data[1]?.document, { pageId: id(22) })
    assert.equal(JSON.stringify(summary).includes('private raw field'), false)
    assert.equal(JSON.stringify(full).includes('private raw field'), false)
    assert.equal(full.data[0]?.lastMessagePreview, 'Sensitive preview')
    assert.equal(summaryFixture.sql.length, 2, 'only activity and unread aggregates, beside the spoken probe')
    assert.equal(fullFixture.sql.length, 5, 'full browser still enriches previews, active runs and outcomes')
    assert.equal(JSON.stringify(summary).includes('Sensitive preview'), false)
    const next = await listAgentConversationSummariesForUser(summaryFixture.prisma, {
      ...input, cursor: summary.meta.nextCursor ?? undefined,
    })
    assert.deepEqual(next?.data.map((row) => row.id), [id(6)])
    assert.equal(next?.meta.hasMore, false)
  } finally {
    if (previous === undefined) delete process.env.UOA_DOMAIN
    else process.env.UOA_DOMAIN = previous
    if (config === undefined) delete process.env.UOA_CONFIG_URL
    else process.env.UOA_CONFIG_URL = config
  }
})

test('summary refuses an invisible ordinary agent before reading thread metadata or activity', async () => {
  const f = fixture(false)
  assert.equal(await listAgentConversationSummariesForUser(f.prisma, input), null)
  assert.equal(f.sql.length, 0)
  assert.equal(f.selections.length, 0)
})
