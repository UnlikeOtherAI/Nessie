/**
 * EXPLAIN for the agent conversation list and "One place counts"
 * (docs/plans/2026-12-17-agent-conversation-organisation.md), at the scale the
 * reviewers asked about: one agent DM with 5,000 spoken conversations, 500
 * ticket workspaces, and a silent schedule conversation holding 35,000 hidden
 * kickoffs.
 *
 * It decides which of the three indexes migration
 * `20261218180000_agent_conversation_sources` adds stay: every read the list,
 * the unread count and the recency make is captured from Prisma's query log
 * and explained with all indexes present, then with each of the three dropped
 * inside a rolled-back transaction. Plans are compared by shape — node types,
 * relations and indexes, never the text with its timings and row counts — so
 * "plan changed" means the planner chose another way. An index whose removal
 * changes no shape and no time is not justified.
 *
 * It also checks the generated column the filters now read on the rows it
 * seeded: every thread an owner table claims carries the kind that owner
 * implies (ticket work `ticket`, an event subject `event`). The same count over
 * a real database is the read-only `scripts/work-kind-owner-check.sql`.
 *
 * Typechecked with the package (`tsconfig.typecheck.json`).
 *
 * Run it only against a throwaway database with every migration applied; it
 * writes ~45,000 rows into a fresh organisation and deletes it afterwards.
 *
 *   DATABASE_URL=postgresql://…/throwaway pnpm --filter @nessie/team-admin exec \
 *     tsx scripts/explain-agent-conversation-list.ts
 */
import { randomUUID } from 'node:crypto'

import { Prisma, PrismaClient } from '@prisma/client'
import { parseProjectId } from '@nessie/schemas'

import { listAgentConversationsForUser } from '../src/agent-conversation-tickets.js'
import { loadLastMessageAtByChannel } from '../src/channel-records.js'
import { spokenThreadIds } from '../src/feed-visible-message.js'
import { loadChannelUnreadCount } from '../src/message-unread.js'
import { loadRoomCountedThreadIds } from '../src/room-counted-thread.js'
import { cleanupSourceRoom, createSourceTrigger, seedSourceRoom } from '../test/agent-source-conversation-fixture.js'

const INDEXES = [
  'messages_feed_visible_thread_created_idx',
  'threads_channel_agent_conversations_idx',
  'agent_ticket_work_agent_id_project_id_idx',
] as const

const CONVERSATIONS = 5_000
const TICKETS = 500
const KICKOFFS = 35_000
const CHUNK = 5_000

type Captured = { label: string; query: string; params: unknown[] }

// Typed as the ordinary client: one whose type carries its log options is a
// different `PrismaClient`, and checking it against every reader below compares
// the whole generated schema. Only the query listener needs the log's type.
const prisma = new PrismaClient<Prisma.PrismaClientOptions>({ log: [{ emit: 'event', level: 'query' }] })
const queryLog = prisma as unknown as {
  $on: (event: 'query', listener: (event: Prisma.QueryEvent) => void) => unknown
}
let capturing: string | null = null
const captured: Captured[] = []
queryLog.$on('query', (event) => {
  if (!capturing || event.query.startsWith('EXPLAIN')) return
  captured.push({ label: capturing, query: event.query, params: JSON.parse(event.params) as unknown[] })
})

const capture = async (label: string, read: () => Promise<unknown>) => {
  capturing = label
  try { await read() } finally { capturing = null }
}

const inChunks = async <T>(rows: T[], write: (chunk: T[]) => Promise<unknown>) => {
  for (let at = 0; at < rows.length; at += CHUNK) await write(rows.slice(at, at + CHUNK))
}

const explain = async (entry: Captured, drop: string | null): Promise<{ ms: number; plan: string }> => {
  try {
    return await prisma.$transaction(async (tx) => {
      if (drop) await tx.$executeRawUnsafe(`DROP INDEX "${drop}"`)
      const rows = await tx.$queryRawUnsafe<Array<{ 'QUERY PLAN': unknown }>>(
        `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${entry.query}`, ...entry.params)
      const [root] = rows[0]!['QUERY PLAN'] as Array<{ 'Execution Time': number; Plan: unknown }>
      throw new Rollback({ ms: root!['Execution Time'], plan: JSON.stringify(root!.Plan) })
    }, { timeout: 120_000 })
  } catch (error) {
    if (error instanceof Rollback) return error.result
    return { ms: Number.NaN, plan: `could not explain: ${error instanceof Error ? error.message : String(error)}` }
  }
}

class Rollback extends Error {
  constructor(readonly result: { ms: number; plan: string }) { super('rollback') }
}

const indexesIn = (plan: string): string[] =>
  [...new Set([...plan.matchAll(/"Index Name":"([^"]+)"/g)].map((match) => match[1]!))]

type PlanNode = { 'Node Type'?: string; 'Index Name'?: string; 'Relation Name'?: string; Plans?: PlanNode[] }

/** What the planner chose, without timings or row counts: a node's type, relation and index, then its children. */
const shapeOf = (plan: string): string => {
  const walk = (node: PlanNode): string => [node['Node Type'], node['Relation Name'], node['Index Name']]
    .filter(Boolean).join(':') + (node.Plans?.length ? `(${node.Plans.map(walk).join(',')})` : '')
  try { return walk(JSON.parse(plan) as PlanNode) } catch { return plan }
}

const main = async () => {
  const seed = await seedSourceRoom(prisma)
  try {
    await prisma.agent.update({ where: { id: seed.agentId }, data: { teamId: seed.teamId } })
    await prisma.teamMember.create({ data: { teamId: seed.teamId, userId: seed.personId, role: 'member' } })
    const start = Date.parse('2026-01-01T00:00:00Z')

    const conversations = Array.from({ length: CONVERSATIONS }, (_, index) => ({
      id: randomUUID(), channelId: seed.dmId, agentId: seed.agentId, startedByUserId: seed.personId,
      title: `Conversation ${index}`, updatedAt: new Date(start + index * 60_000),
    }))
    await inChunks(conversations, (chunk) => prisma.thread.createMany({ data: chunk }))
    await inChunks(conversations.map((thread, index) => ({
      threadId: thread.id, role: 'user' as const, content: 'hello', createdAt: new Date(start + index * 60_000),
    })), (chunk) => prisma.message.createMany({ data: chunk }))

    const trigger = await createSourceTrigger(prisma, seed, { type: 'event', config: {}, name: 'Tickets' })
    for (let index = 0; index < TICKETS; index += 1) {
      const task = await prisma.task.create({ data: {
        organizationId: seed.organizationId, projectId: seed.projectId, title: `Ticket ${index}`,
      } })
      const thread = await prisma.thread.create({ data: { channelId: seed.dmId, agentId: seed.agentId,
        metadata: { triggerId: trigger.id, taskId: task.id } } })
      await prisma.agentTicketWork.create({ data: {
        organizationId: seed.organizationId, agentId: seed.agentId, taskId: task.id, projectId: seed.projectId,
        threadId: thread.id, triggerId: trigger.id, status: 'active',
      } })
      await prisma.message.create({ data: { threadId: thread.id, role: 'assistant', content: 'Working on it.' } })
    }

    const silent = await prisma.thread.create({ data: { channelId: seed.dmId, agentId: seed.agentId,
      startedByUserId: seed.personId } })
    await createSourceTrigger(prisma, seed, { targetThreadId: seed.generalId, reportThreadId: silent.id })
    await inChunks(Array.from({ length: KICKOFFS }, (_, index) => ({
      threadId: silent.id, role: 'system' as const, content: 'Run the check.',
      createdAt: new Date(start + (CONVERSATIONS + index) * 60_000),
    })), (chunk) => prisma.message.createMany({ data: chunk }))
    await prisma.$executeRawUnsafe('ANALYZE threads, messages, agent_ticket_work, channels, agent_bindings')

    const viewer = { agentId: seed.agentId, organizationId: seed.organizationId, teamId: seed.teamId,
      userId: seed.personId }
    await capture('list: the DM, first page', () => listAgentConversationsForUser(prisma, { ...viewer,
      channelId: seed.dmId, limit: 30 }))
    await capture('list: every room, first page', () => listAgentConversationsForUser(prisma, { ...viewer, limit: 30 }))
    await capture('list: Tickets tab', () => listAgentConversationsForUser(prisma, { ...viewer, limit: 30,
      filter: { work: 'ticket' } }))
    await capture('list: Tickets tab of one project', () => listAgentConversationsForUser(prisma, { ...viewer,
      limit: 30, filter: { work: 'ticket', projectId: parseProjectId(seed.projectId) } }))
    await capture('list: Ongoing', () => listAgentConversationsForUser(prisma, { ...viewer, channelId: seed.dmId,
      limit: 30, filter: { bound: 'only' } }))
    await capture('room unread', () => loadChannelUnreadCount(prisma, seed.dmId, seed.personId))
    await capture('room recency', () => loadLastMessageAtByChannel(prisma, [seed.dmId]))
    const threadIds = (await prisma.thread.findMany({ where: { channelId: seed.dmId }, select: { id: true } }))
      .map((row) => row.id)
    await capture('room-counted threads', () => loadRoomCountedThreadIds(prisma, threadIds))
    // The list's candidate read admits each batch by this probe; one batch's worth, newest first.
    const batch = (await prisma.thread.findMany({ where: { channelId: seed.dmId },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], take: 500, select: { id: true } })).map((row) => row.id)
    await capture('list candidate read: spoken probe', () => spokenThreadIds(prisma, batch))

    for (const entry of captured) {
      const base = await explain(entry, null)
      console.log(`\n## ${entry.label} — ${base.ms.toFixed(1)} ms, indexes ${indexesIn(base.plan).join(', ') || 'none'}`)
      console.log(entry.query.slice(0, 400))
      for (const index of INDEXES) {
        const without = await explain(entry, index)
        const changed = shapeOf(without.plan) !== shapeOf(base.plan)
        console.log(`  without ${index}: ${without.ms.toFixed(1)} ms${changed ? ' (plan changed)' : ''}`)
      }
    }

    // Only the rows seeded here: the count over a real database is work-kind-owner-check.sql.
    const owners = await prisma.$queryRawUnsafe<Array<{ owner: string; mismatched: bigint; owned: bigint }>>(`
      SELECT 'agent_ticket_work' AS owner, COUNT(*) FILTER (WHERE t.work_kind IS DISTINCT FROM 'ticket') AS mismatched,
             COUNT(*) AS owned
        FROM threads t WHERE t.channel_id = $1::uuid
         AND EXISTS (SELECT 1 FROM agent_ticket_work w WHERE w.thread_id = t.id)
      UNION ALL
      SELECT 'agent_trigger_subject_threads', COUNT(*) FILTER (WHERE t.work_kind IS DISTINCT FROM 'event'), COUNT(*)
        FROM threads t WHERE t.channel_id = $1::uuid
         AND EXISTS (SELECT 1 FROM agent_trigger_subject_threads s WHERE s.thread_id = t.id)`, seed.dmId)
    for (const row of owners) {
      console.log(`\n${row.owner}: ${row.mismatched} of ${row.owned} owned threads with the wrong work_kind (must be 0)`)
    }
  } finally {
    await cleanupSourceRoom(prisma, seed)
    await prisma.$disconnect()
  }
}

await main()
