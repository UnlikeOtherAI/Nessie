import type { Prisma } from '@prisma/client'
import type { CommsEndpoint } from '@nessie/schemas'

/** An endpoint as `GET /api/comms/endpoints` reads it: `grants` is the viewer's own, at most one. */
export type CommsEndpointRecordRow = Prisma.CommsEndpointGetPayload<{
  include: {
    mailboxConnection: { select: { status: true } }
    grants: true
  }
}>

/**
 * One endpoint as one viewer sees it. Pure, so that every provider's record is
 * built in this one place.
 *
 * Only email endpoints exist before the Facebook and Instagram connect flow,
 * so the provider-specific answers here are email's: an email endpoint cannot
 * be disconnected or given agents, and has no Meta connection.
 */
export const commsEndpointRecord = (
  endpoint: CommsEndpointRecordRow,
  viewer: { isAdmin: boolean },
): CommsEndpoint => {
  const role = endpoint.grants[0]?.role ?? null
  const mailboxActive = endpoint.mailboxConnection?.status === 'active'
  const manages = role === 'manager' && viewer.isAdmin
  return {
    id: endpoint.id,
    label: endpoint.label,
    address: endpoint.address,
    provider: endpoint.provider,
    teamId: endpoint.teamId,
    mailboxConnectionId: endpoint.mailboxConnectionId,
    status: endpoint.status,
    canRead: true,
    canReply: endpoint.status === 'active'
      && endpoint.provider === 'email'
      && mailboxActive
      && (role === 'responder' || role === 'manager'),
    canSync: endpoint.provider === 'email' && mailboxActive && manages,
    canManage: manages,
    historyComplete: endpoint.historyCompleteAt !== null,
    historyTruncated: endpoint.historyTruncated,
    activatedAt: endpoint.senderActivatedAt?.toISOString() ?? null,
    health: endpoint.syncHealthCode === 'not_synced' ? 'unavailable'
      : endpoint.syncHealthCode !== 'healthy' ? 'needs_attention'
        : mailboxActive ? 'healthy' : 'unavailable',
    syncHealthCode: endpoint.syncHealthCode,
    lastSyncAttemptAt: endpoint.lastSyncAttemptAt?.toISOString() ?? null,
    lastSyncedAt: endpoint.lastSyncedAt?.toISOString() ?? null,
    repliesEnabled: endpoint.status === 'active',
    canDisconnect: false,
    canManageAgents: false,
    connection: null,
    roomChannelId: endpoint.roomChannelId,
  }
}
