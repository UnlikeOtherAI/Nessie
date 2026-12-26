import type { Prisma } from '@prisma/client'
import type { CommsEndpoint } from '@nessie/schemas'
import { connectionAllowsComments, mailboxEditAuthority, sharedMailboxIsActive } from '@nessie/team-admin'

import { isWhatsAppSubmissionChannel } from './whatsapp-templates/sender.js'

/** What the endpoint list reads beside each endpoint: its credential stores and the viewer's grant. */
export const commsEndpointRecordInclude = (viewerUserId: string) => ({
  gmailConnection: { select: { status: true, ownerUserId: true, teamId: true, providerAccountId: true } },
  whatsAppConnection: { select: { subscribedAt: true } },
  mailboxConnection: { select: {
    status: true, teamId: true, ownerUserId: true, clientsOnly: true, createdByUserId: true,
  } },
  metaPageConnection: { select: { status: true, lastVerifiedAt: true, grantedScopes: true } },
  smsAllocations: { where: { endedAt: null }, select: { number: {
    select: { status: true, routingReady: true, registrationReady: true },
  } } },
  grants: { where: { userId: viewerUserId } },
}) satisfies Prisma.CommsEndpointInclude

/** An endpoint as `GET /api/v1/comms/endpoints` reads it: `grants` is the viewer's own, at most one. */
export type CommsEndpointRecordRow = Prisma.CommsEndpointGetPayload<{
  include: {
    gmailConnection: { select: { status: true; ownerUserId: true; teamId: true; providerAccountId: true } }
    whatsAppConnection: { select: { subscribedAt: true } }
    mailboxConnection: { select: {
      status: true; teamId: true; ownerUserId: true; clientsOnly: true; createdByUserId: true
    } }
    metaPageConnection: { select: { status: true; lastVerifiedAt: true; grantedScopes: true } }
    smsAllocations: { select: { number: { select: { status: true; routingReady: true; registrationReady: true } } } }
    grants: true
  }
}>

const sharedGmail = (endpoint: CommsEndpointRecordRow): boolean => endpoint.gmailProviderAccountId !== null

const sourceConnection = (endpoint: CommsEndpointRecordRow, senderActive: boolean): CommsEndpoint['connection'] => {
  if ((endpoint.provider === 'facebook' || endpoint.provider === 'instagram') && endpoint.metaPageConnection) return {
    status: endpoint.metaPageConnection.status,
    lastVerifiedAt: endpoint.metaPageConnection.lastVerifiedAt?.toISOString() ?? null,
  }
  const whatsApp = endpoint.provider === 'whatsapp' && endpoint.whatsAppConnection !== null
  if (!whatsApp && !(endpoint.provider === 'email' && sharedGmail(endpoint))) return null
  if (endpoint.status === 'disconnected') return { status: 'disconnected', lastVerifiedAt: null }
  // Meta refused the number's token; a shared Gmail lost its grant, or the sync found its owner without team access.
  const lost = whatsApp ? endpoint.syncHealthCode === 'provider_needs_reauthorization'
    : !senderActive || endpoint.syncHealthCode === 'monitor_needs_reauthorization'
  return { status: lost ? 'needs_reauthorization' : 'active', lastVerifiedAt: null }
}

/**
 * One endpoint as one viewer sees it. Pure, so that every provider's record is
 * built in this one place.
 *
 * An email endpoint's sender is its mailbox connection, or the owner's Google
 * grant for a shared Gmail; a Facebook or Instagram endpoint's is its Page
 * connection; a direct WhatsApp number's is its confirmed Meta subscription; a
 * website chat has no provider to call, so it sends while it is active, and
 * neither has Nessie Support's channel, whose answers Nessie carries into the
 * reporter's own direct message. Meta,
 * direct WhatsApp, shared Gmail and Clients-only mailbox channels are
 * disconnected here; email, Meta and website chat channels can be given
 * agents. Other email lifecycle belongs to its shared mailbox, a website
 * chat's to its own page. A website chat replies from creation, but counts as
 * a Clients channel only from the first time its code loads on an allowed
 * website, which is when the public config route stamps `senderActivatedAt`
 * (`activatedAt`).
 *
 * `connection` is the state of the source a channel depends on: the Page
 * connection, a WhatsApp number's Meta access, or the Google grant behind a
 * shared Gmail, which needs reconnecting once the grant or its owner's team
 * access is gone.
 */
export const commsEndpointRecord = (
  endpoint: CommsEndpointRecordRow,
  /** `whatsAppApproval`: this deployment can send a wording to Meta (`readWhatsAppTemplateConfig`). */
  viewer: { isAdmin: boolean; userId: string; whatsAppApproval?: boolean },
): CommsEndpoint => {
  const role = endpoint.grants[0]?.role ?? null
  const mailbox = endpoint.mailboxConnection
  const meta = endpoint.provider === 'facebook' || endpoint.provider === 'instagram'
  const web = endpoint.provider === 'web'
  const apple = endpoint.provider === 'apple_business'
  const nessie = endpoint.provider === 'nessie'
  // An SMS endpoint's sender is its current number, ready to send exactly when a conversation's reply is.
  const number = endpoint.smsAllocations[0]?.number
  const senderActive = meta
    ? endpoint.metaPageConnection?.status === 'active'
    : endpoint.provider === 'sms'
      ? number?.status === 'active' && number.routingReady && number.registrationReady
      : apple || web || nessie
        || (endpoint.provider === 'whatsapp' && !!endpoint.whatsAppConnection?.subscribedAt)
        || (endpoint.provider === 'email' && sharedMailboxIsActive(endpoint))
  const manages = (endpoint.audience === 'team' && viewer.isAdmin) || role === 'manager' && (viewer.isAdmin || endpoint.audience !== null || web || (endpoint.provider === 'email' && endpoint.grantRequired))
  const source = sourceConnection(endpoint, senderActive)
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
    // The submit route's three checks: the deployment, the channel, and who is asking (`requireOutreachWriter`).
    canSubmitWhatsAppTemplate: viewer.whatsAppApproval === true && isWhatsAppSubmissionChannel(endpoint)
      && (viewer.isAdmin || role === 'manager'),
    canRead: true,
    canReply: endpoint.status === 'active'
      && senderActive
      && ((!apple && endpoint.audience === 'team') || role === 'responder' || role === 'manager'),
    // A website chat has nothing to fetch: its visitors write to the store.
    canSync: !web && !apple && !nessie && endpoint.provider !== 'whatsapp' && senderActive && manages,
    canManage: manages,
    // The route's own rule (`mailboxEditAuthority`), so Edit is offered exactly where it will be accepted.
    canEditMailbox: mailbox !== null && mailbox.status !== 'disabled' && endpoint.status !== 'disconnected'
      && mailboxEditAuthority(mailbox, {
        admin: viewer.isAdmin, managesChannel: role === 'manager', userId: viewer.userId,
      }) !== null,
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
    // A shared personal number's channel handed its connection to the Team channel, so it has none to disconnect.
    canDisconnect: (apple || meta || (endpoint.provider === 'email' && (endpoint.grantRequired || sharedGmail(endpoint)))
      || (endpoint.provider === 'whatsapp' && endpoint.whatsAppConnection !== null)) && manages,
    canManageAgents: (apple || meta || web || endpoint.provider === 'email' || (endpoint.provider === 'whatsapp' && endpoint.audience === 'team' && senderActive)) && manages && endpoint.status !== 'disconnected',
    connection: source,
    roomChannelId: endpoint.roomChannelId,
    commentsAllowed: (endpoint.provider === 'facebook' || endpoint.provider === 'instagram')
      && endpoint.metaPageConnection !== null
      && connectionAllowsComments(endpoint.metaPageConnection, endpoint.provider),
  }
}
