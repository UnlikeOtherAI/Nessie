import { Prisma } from '@prisma/client'
import {
  CLIENTS_REPLY_PURPOSE,
  CLIENTS_SERVICE_PURPOSE,
  ClientsOutcomesReadInputSchema,
  CommsRecordValueSchema,
  decodeKeysetCursor,
  encodeKeysetCursor,
} from '@nessie/schemas'

import { confinedInternalEventRun } from '../execute/internal-event-run-setup.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { agentClientChannels, channelName, stampClientsRead } from './clients-conversations.js'

/*
 * `clients_outcomes_read` (docs/standards/clients-records.md → "Reading the
 * outcomes"): what the weekly review measures. A safe read of the `outcome`
 * entries customer runs recorded on the channels this agent holds a valid row
 * on, in the run's team: counts by outcome, channel and period, or the entries
 * behind one count. Gated here, at the top of the handler: the agent's live
 * Clients rows (`agentClientChannels`), and a run that is neither a customer's
 * wake, a service run, nor an untrusted event's wake — none of which hold it
 * anyway. This is the point `resolveAgentClientsAccess(run)` joins.
 */

type ClientsToolResult = { outputPreview: string }

export const CLIENTS_OUTCOMES_NOT_HERE = 'Outcomes are read on a review or a person’s request, never on a run a '
  + 'customer’s message or an outside event woke.'
const WEEK_MS = 7 * 24 * 60 * 60 * 1000

type CountRow = { endpoint_id: string; outcome: string | null; bucket: Date | null; count: bigint }

export const runClientsOutcomesReadTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ClientsToolResult> => {
  const purpose = context.actorContext.actionContext.purpose
  if (purpose === CLIENTS_REPLY_PURPOSE || purpose === CLIENTS_SERVICE_PURPOSE
    || confinedInternalEventRun(context.actorContext)) throw new Error(CLIENTS_OUTCOMES_NOT_HERE)
  const args = ClientsOutcomesReadInputSchema.parse(input)
  const channels = await agentClientChannels(context, 'read')
  const chosen = args.endpointId ? channels.filter((channel) => channel.endpointId === args.endpointId) : channels
  if (chosen.length === 0) throw new Error('That is not a Clients channel you were added to.')
  stampClientsRead(context, chosen)
  const until = args.until ? new Date(args.until) : new Date()
  const since = args.since ? new Date(args.since) : new Date(until.getTime() - WEEK_MS)
  if (since.getTime() >= until.getTime()) throw new Error('since must be before until.')
  const names = new Map(chosen.map((channel) => [channel.endpointId, channelName(channel)]))
  const endpointIds = chosen.map((channel) => channel.endpointId)
  const organizationId = context.channel.organizationId

  if (args.view === 'counts') {
    const bucket = args.period === 'total' ? Prisma.sql`NULL::timestamp`
      : Prisma.sql`date_trunc(${args.period}, created_at)`
    const rows = await context.prisma.$queryRaw<CountRow[]>(Prisma.sql`
      SELECT endpoint_id, value->>'outcome' AS outcome, ${bucket} AS bucket, count(*) AS count
      FROM comms_record_entries
      WHERE organization_id = ${organizationId}::uuid AND kind = 'outcome'::"CommsRecordKind"
        AND endpoint_id = ANY(${endpointIds}::uuid[])
        AND created_at >= ${since} AND created_at < ${until}
        ${args.outcome ? Prisma.sql`AND value->>'outcome' = ${args.outcome}` : Prisma.empty}
      GROUP BY 1, 2, 3 ORDER BY 3 NULLS FIRST, 1, 2`)
    return { outputPreview: JSON.stringify({
      since: since.toISOString(), until: until.toISOString(), period: args.period,
      counts: rows.map((row) => ({ endpointId: row.endpoint_id, channel: names.get(row.endpoint_id) ?? null,
        outcome: row.outcome, ...(row.bucket ? { periodStart: row.bucket.toISOString() } : {}),
        count: Number(row.count) })),
    }) }
  }

  const cursor = decodeKeysetCursor(args.cursor)
  if (args.cursor && !cursor) throw new Error('That cursor is not one this tool gave.')
  const rows = await context.prisma.commsRecordEntry.findMany({
    where: { organizationId, kind: 'outcome', endpointId: { in: endpointIds },
      createdAt: { gte: since, lt: until },
      ...(args.outcome ? { value: { path: ['outcome'], equals: args.outcome } } : {}),
      ...(cursor ? { OR: [{ createdAt: { lt: cursor.createdAt } },
        { createdAt: cursor.createdAt, id: { lt: cursor.id } }] } : {}) },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: args.limit + 1,
    select: { id: true, conversationId: true, endpointId: true, agentId: true, value: true, createdAt: true },
  })
  const page = rows.slice(0, args.limit)
  const last = page.at(-1)
  return { outputPreview: JSON.stringify({
    since: since.toISOString(), until: until.toISOString(),
    entries: page.flatMap((row) => {
      const value = CommsRecordValueSchema.safeParse(row.value)
      return value.success && value.data.kind === 'outcome' ? [{ conversationId: row.conversationId,
        endpointId: row.endpointId, channel: names.get(row.endpointId) ?? null, outcome: value.data.outcome,
        agentId: row.agentId, recordedAt: row.createdAt.toISOString() }] : []
    }),
    nextCursor: rows.length > args.limit && last
      ? encodeKeysetCursor({ id: last.id, createdAt: last.createdAt }) : null,
  }) }
}
