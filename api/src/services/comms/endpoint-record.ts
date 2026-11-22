import type { Prisma } from '@prisma/client'
import type { CommsEndpoint } from '@nessie/schemas'
import { connectionAllowsComments, sharedMailboxIsActive } from '@nessie/team-admin'

/** What the endpoint list reads beside each endpoint: its credential stores and the viewer's grant. */
export const commsEndpointRecordInclude = (viewerUserId: string) => ({
  gmailConnection: { select: { status: true, ownerUserId: true, teamId: true, providerAccountId: true } },
  whatsAppConnection: { select: { subscribedAt: true } },
  mailboxConnection: { select: { status: true, teamId: true } },
  metaPageConnection: { select: { status: true, lastVerifiedAt: true, grantedScopes: true } },
  smsAllocations: { where: { endedAt: null }, select: { number: {
    select: { status: true, routingReady: true, registrationReady: true },
  } } },
  grants: { where: { userId: viewerUserId } },
}) satisfies Prisma.CommsEndpointInclude

/** An endpoint as `GET /api/comms/endpoints` reads it: `grants` is the viewer's own, at most one. */
export type CommsEndpointRecordRow = Prisma.CommsEndpointGetPayload<{
  include: {
    gmailConnection: { select: { status: true; ownerUserId: true; teamId: true; providerAccountId: true } }
    whatsAppConnection: { select: { subscribedAt: true } }
    mailboxConnection: { select: { status: true; teamId: true } }
    metaPageConnection: { select: { status: true; lastVerifiedAt: true; grantedScopes: true } }
    smsAllocations: { select: { number: { select: { status: true; routingReady: true; registrationReady: true } } } }
    grants: true
  }
}>

/**
 * One endpoint as one viewer sees it. Pure, so that every provider's record is
 * built in this one place.
 *
 * An email endpoint's sender is its mailbox connection; a Facebook or
 * Instagram endpoint's is its Page connection; a website chat has no provider
 * to call, so it sends while it is active. Only a Meta endpoint can be
 * disconnected here; email, Meta and website chat channels can be given
 * agents. Email lifecycle belongs to its shared mailbox, a website chat's to
 * its own page. A website chat replies from creation, but counts as a Clients
 * channel only from the first time its code loads on an allowed website, which
 * is when the public config route stamps `senderActivatedAt` (`activatedAt`).
 */
export const commsEndpointRecord = (
  endpoint: CommsEndpointRecordRow,
  viewer: { isAdmin: boolean },
): CommsEndpoint => {
  const role = endpoint.grants[0]?.role ?? null
  const meta = endpoint.provider === 'facebook' || endpoint.provider === 'instagram'
  const web = endpoint.provider === 'web'
  // An SMS endpoint's sender is its current number, ready to send exactly when a conversation's reply is.
  const number = endpoint.smsAllocations[0]?.number
  const senderActive = meta
    ? endpoint.metaPageConnection?.status === 'active'
    : endpoint.provider === 'sms'
      ? number?.status === 'active' && number.routingReady && number.registrationReady
      : web || (endpoint.provider === 'whatsapp' && !!endpoint.whatsAppConnection?.subscribedAt) || (endpoint.provider === 'email' && sharedMailboxIsActive(endpoint))
  const manages = (endpoint.audience === 'team' && viewer.isAdmin) || role === 'manager' && (viewer.isAdmin || endpoint.audience !== null || web || (endpoint.provider === 'email' && endpoint.grantRequired))
  return {
    id: endpoint.id,
    label: endpoint.label,
    address: endpoint.address,
    provider: endpoint.provider,
    teamId: endpoint.teamId,
    mailboxConnectionId: endpoint.mailboxConnectionId,
    status: endpoint.status,
    audience: endpoint.audience,
    whatsAppTemplateSender: endpoint.provider === 'whatsapp' && endpoint.audience === null,
    canRead: true,
    canReply: endpoint.status === 'active'
      && senderActive
      && (endpoint.audience === 'team' || role === 'responder' || role === 'manager'),
    // A website chat has nothing to fetch: its visitors write to the store.
    canSync: !web && endpoint.provider !== 'whatsapp' && senderActive && manages,
    canManage: manages,
    historyComplete: endpoint.historyCompleteAt !== null,
    historyTruncated: endpoint.historyTruncated,
    activatedAt: endpoint.senderActivatedAt?.toISOString() ?? null,
    health: web ? 'healthy'
      : endpoint.syncHealthCode === 'not_synced' ? 'unavailable'
        : endpoint.syncHealthCode !== 'healthy' ? 'needs_attention'
          : senderActive ? 'healthy' : 'unavailable',
    syncHealthCode: endpoint.syncHealthCode,
    lastSyncAttemptAt: endpoint.lastSyncAttemptAt?.toISOString() ?? null,
    lastSyncedAt: endpoint.lastSyncedAt?.toISOString() ?? null,
    repliesEnabled: endpoint.status === 'active',
    canDisconnect: (meta || (endpoint.provider === 'email' && endpoint.grantRequired)) && manages,
    canManageAgents: (meta || web || endpoint.provider === 'email' || (endpoint.provider === 'whatsapp' && endpoint.audience === 'team' && senderActive)) && manages && endpoint.status !== 'disconnected',
    connection: meta && endpoint.metaPageConnection
      ? {
        status: endpoint.metaPageConnection.status,
        lastVerifiedAt: endpoint.metaPageConnection.lastVerifiedAt?.toISOString() ?? null,
      }
      : null,
    roomChannelId: endpoint.roomChannelId,
    commentsAllowed: (endpoint.provider === 'facebook' || endpoint.provider === 'instagram')
      && endpoint.metaPageConnection !== null
      && connectionAllowsComments(endpoint.metaPageConnection, endpoint.provider),
  }
}
