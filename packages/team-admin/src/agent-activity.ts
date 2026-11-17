import { Prisma, type PrismaClient } from '@prisma/client'
import type { AgentRecord } from '@nessie/schemas'

import { buildAccessibleChannelWhere, mapAgentRecord } from './agent-record.js'
import type { AgentEntitlementScope } from './agent-list.js'

/**
 * The channels whose activity an agent record may report to this caller: the
 * rooms they can see inside the selected team (owners and admins: every room
 * of it). Bindings, the latest message and the latest run all read through
 * this one `where`, so a record never says more than the caller could open.
 */
export const agentActivityChannelWhere = (scope: AgentEntitlementScope): Prisma.ChannelWhereInput =>
  buildAccessibleChannelWhere({
    includeAllOrgChannels: scope.includeUnbound,
    organizationId: scope.organizationId,
    teamId: scope.teamId,
    userId: scope.userId,
  })

type LatestMessageRow = { agent_id: string; created_at: Date }
type LatestRunRow = {
  agent_id: string
  created_at: Date
  ended_at: Date | null
  run_id: string
  started_at: Date | null
  status: NonNullable<Parameters<typeof mapAgentRecord>[0]['runs']>[number]['status']
  tool_name: string | null
}
type AgentActivity = Pick<Parameters<typeof mapAgentRecord>[0], 'messages' | 'runs'>

/**
 * Each agent's latest visible message and latest visible run (with that run's
 * latest tool call), for the status and "last active" a record shows.
 *
 * A nested `take: 1` in a list `include` is not a limit: Prisma reads every
 * related row of every listed agent and trims in memory, which made the
 * organisation's one Personal Assistant row cost its whole history on every
 * Agents load. Here each agent is one newest-first probe (`LIMIT 1` inside a
 * LATERAL) on `messages_agent_id_created_at_id_keyset_idx` and
 * `runs_agent_id_created_at_idx`, restricted to the threads of the rooms
 * `agentActivityChannelWhere` admits — resolved first by that same Prisma
 * `where`, never restated in SQL. A one-agent read pushes that predicate
 * directly into top-level probes, avoiding the channel enumeration entirely.
 */
export const loadAgentActivity = async (
  prisma: PrismaClient,
  agentIds: string[],
  scope: AgentEntitlementScope,
): Promise<Map<string, AgentActivity>> => {
  const activity = new Map<string, AgentActivity>(agentIds.map((id) => [id, { messages: [], runs: [] }]))
  if (agentIds.length === 0) return activity
  if (agentIds.length === 1) {
    const agentId = agentIds[0]!
    const thread = { channel: agentActivityChannelWhere(scope) }
    const [message, run] = await Promise.all([
      prisma.message.findFirst({ where: { agentId, thread },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { createdAt: true } }),
      prisma.run.findFirst({ where: { agentId, thread }, orderBy: { createdAt: 'desc' },
        select: { id: true, createdAt: true, status: true } }),
    ])
    const tool = run ? await prisma.toolCall.findFirst({ where: { runId: run.id },
      orderBy: { startedAt: 'desc' }, select: { endedAt: true, startedAt: true, toolName: true } }) : null
    activity.set(agentId, { messages: message ? [message] : [],
      runs: run ? [{ ...run, toolCalls: tool ? [tool] : [] }] : [] })
    return activity
  }
  const channels = await prisma.channel.findMany({
    where: agentActivityChannelWhere(scope),
    select: { id: true },
  })
  if (channels.length === 0) return activity
  const agents = Prisma.sql`unnest(${agentIds}::uuid[]) AS a(id)`
  const visibleThreads = Prisma.sql`(
    SELECT t.id FROM "threads" t WHERE t.channel_id = ANY(${channels.map((channel) => channel.id)}::uuid[])
  )`
  const [messages, runs] = await Promise.all([
    prisma.$queryRaw<LatestMessageRow[]>(Prisma.sql`
      SELECT a.id AS agent_id, latest.created_at
      FROM ${agents}
      CROSS JOIN LATERAL (
        SELECT m.created_at
        FROM "messages" m
        WHERE m.agent_id = a.id AND m.thread_id IN ${visibleThreads}
        ORDER BY m.created_at DESC, m.id DESC
        LIMIT 1
      ) latest
    `),
    prisma.$queryRaw<LatestRunRow[]>(Prisma.sql`
      SELECT a.id AS agent_id, r.id AS run_id, r.created_at, r.status::text AS status,
        tc.started_at, tc.ended_at, tc.tool_name
      FROM ${agents}
      CROSS JOIN LATERAL (
        SELECT rr.id, rr.created_at, rr.status
        FROM "runs" rr
        WHERE rr.agent_id = a.id AND rr.thread_id IN ${visibleThreads}
        ORDER BY rr.created_at DESC
        LIMIT 1
      ) r
      LEFT JOIN LATERAL (
        SELECT c.started_at, c.ended_at, c.tool_name
        FROM "tool_calls" c
        WHERE c.run_id = r.id
        ORDER BY c.started_at DESC
        LIMIT 1
      ) tc ON true
    `),
  ])
  for (const row of messages) activity.get(row.agent_id)?.messages?.push({ createdAt: row.created_at })
  for (const row of runs) {
    activity.get(row.agent_id)?.runs?.push({
      createdAt: row.created_at,
      id: row.run_id,
      status: row.status,
      toolCalls: row.started_at && row.tool_name
        ? [{ endedAt: row.ended_at, startedAt: row.started_at, toolName: row.tool_name }]
        : [],
    })
  }
  return activity
}

export type AgentRecordReadOptions = {
  /** Activity facts already read for the same entitled request scope. */
  activityFacts?: Map<string, AgentActivity>
  /**
   * Read each agent's latest visible message and run (`lastActivityAt` and the
   * live run fields). Off for lists: each probe walks the agent's history
   * newest first until it reaches a room the reader can see, so a list paid
   * for every listed agent's whole history the reader could not see (a
   * member's 229-agent catalogue read 35,689 messages, 142,807 buffers, on
   * every page load) to fill fields no list row draws. Without it a record
   * reads as it does when nothing visible has happened: `lastActivityAt` is
   * `updatedAt` and no run is live. The one-agent record keeps it.
   */
  activity?: boolean
  /**
   * Read the instructions and speaking style. Off for the catalogue every page
   * reads: they are the bulk of a row and only the agent's own record shows them.
   */
  instructions?: boolean
}

/** Map entitled agent rows to records, with their activity read as above. */
export const mapEntitledAgentRecords = async (
  prisma: PrismaClient,
  agents: Array<Omit<Parameters<typeof mapAgentRecord>[0], 'messages' | 'runs'>>,
  scope: AgentEntitlementScope,
  options: AgentRecordReadOptions = {},
): Promise<AgentRecord[]> => {
  if (options.activity === false) return agents.map((agent) => mapAgentRecord(agent))
  const activity = options.activityFacts ?? await loadAgentActivity(prisma, agents.map((agent) => agent.id), scope)
  return agents.map((agent) => mapAgentRecord({ ...agent, ...activity.get(agent.id) }))
}
