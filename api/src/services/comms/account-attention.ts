import { Prisma, type PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { visibleCommsEndpointIds } from './access.js'

/** New customer work for this viewer, aggregated without materializing messages or conversations. */
export const countCommsAccountAttention = async (prisma: PrismaClient, actor: AuthorizedActionContext) => {
  const endpointIds = await visibleCommsEndpointIds(prisma, actor)
  if (endpointIds.length === 0) return []
  return prisma.$queryRaw<Array<{ endpointId: string; count: number }>>(Prisma.sql`
    SELECT endpoint.id::text AS "endpointId", count(DISTINCT conversation.id)::int AS count
    FROM comms_endpoints endpoint
    JOIN comms_streams stream ON stream.endpoint_id = endpoint.id
    JOIN comms_messages message ON message.stream_id = stream.id
    JOIN comms_conversations conversation ON conversation.id = message.conversation_id
    LEFT JOIN user_read_states marker ON marker.scope_kind = 'comms_conversation'
      AND marker.scope_id = conversation.id
      AND marker.actor_id = ${actor.actor.actorId}::uuid
    WHERE endpoint.organization_id = ${actor.tenant.organizationId}::uuid
      AND endpoint.id = ANY(${endpointIds}::uuid[])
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
            OR participant_endpoint.id <> ALL(${endpointIds}::uuid[]))
      )
    GROUP BY endpoint.id ORDER BY endpoint.id
  `)
}
