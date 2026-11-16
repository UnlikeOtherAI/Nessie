import { Prisma, type PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { visibleCommsTeamIds } from './access.js'

/**
 * The inbound messages that make a conversation new customer work for this
 * viewer: unread by them, unreplied, in a conversation that needs a reply or
 * routing and touches only the viewer's own teams. Both counts below read this
 * one clause, so the section's number and its accounts' numbers cannot
 * disagree about what is waiting.
 */
const attentionFrom = (actor: AuthorizedActionContext, teamIds: string[]) => Prisma.sql`
    FROM comms_endpoints endpoint
    JOIN comms_streams stream ON stream.endpoint_id = endpoint.id
    JOIN comms_messages message ON message.stream_id = stream.id
    JOIN comms_conversations conversation ON conversation.id = message.conversation_id
    LEFT JOIN comms_conversation_reads marker ON marker.conversation_id = conversation.id
      AND marker.user_id = ${actor.actor.actorId}::uuid
    WHERE endpoint.organization_id = ${actor.tenant.organizationId}::uuid
      AND endpoint.team_id = ANY(${teamIds}::uuid[])
      AND conversation.organization_id = ${actor.tenant.organizationId}::uuid
      AND conversation.state IN ('needs_reply', 'needs_routing')
      AND message.kind = 'inbound' AND message.provider_deleted_at IS NULL
      AND message.imported_at IS NULL AND message.replied_at IS NULL AND message.no_reply_needed_at IS NULL
      AND (marker.last_read_at IS NULL OR message.created_at > marker.last_read_at)
      AND NOT EXISTS (
        SELECT 1 FROM comms_conversation_streams participant
        JOIN comms_streams participant_stream ON participant_stream.id = participant.stream_id
        JOIN comms_endpoints participant_endpoint ON participant_endpoint.id = participant_stream.endpoint_id
        WHERE participant.conversation_id = conversation.id
          AND (participant_endpoint.organization_id <> ${actor.tenant.organizationId}::uuid
            OR participant_endpoint.team_id <> ALL(${teamIds}::uuid[]))
      )`

/** New customer work for this viewer, aggregated without materializing messages or conversations. */
export const countCommsAccountAttention = async (prisma: PrismaClient, actor: AuthorizedActionContext) => {
  const teamIds = await visibleCommsTeamIds(prisma, actor)
  if (teamIds.length === 0) return []
  return prisma.$queryRaw<Array<{ endpointId: string; count: number }>>(Prisma.sql`
    SELECT endpoint.id::text AS "endpointId", count(DISTINCT conversation.id)::int AS count
    ${attentionFrom(actor, teamIds)}
    GROUP BY endpoint.id ORDER BY endpoint.id
  `)
}

/**
 * The same work as one number, for the Clients button: each conversation
 * once, however many of the team's accounts it has messages on, so it is not
 * the sum of the per-account counts.
 */
export const countCommsAttentionConversations = async (
  prisma: PrismaClient, actor: AuthorizedActionContext,
): Promise<number> => {
  const teamIds = await visibleCommsTeamIds(prisma, actor)
  if (teamIds.length === 0) return 0
  const [row] = await prisma.$queryRaw<Array<{ count: number }>>(Prisma.sql`
    SELECT count(DISTINCT conversation.id)::int AS count
    ${attentionFrom(actor, teamIds)}
  `)
  return row?.count ?? 0
}
