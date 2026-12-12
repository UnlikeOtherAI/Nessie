import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { parseWhatsAppConnection, serializeWhatsAppConnection } from '@nessie/db'
import { CommsStoredAttachmentsSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { advanceCommsEndpointFences, captureCommsSourceAuthority, hasPendingCommsAttachment,
  queueCommsAttachmentSync, resolveContactIdentity } from '@nessie/team-admin'
import type { RouteDeps } from '../../routes/types.js'
import { canShareMailboxInTeam } from './mailbox-sharing.js'
import { WhatsAppSetupError } from './whatsapp-connect.js'

type Target = { id: string; organizationId: string; teamId: string; externalAccountId: string }

/** Publish only provider history. Private conversation identifiers keep protecting drafts, notes and approval cards. */
const publishWhatsAppHistory = async (tx: Prisma.TransactionClient, sourceId: string, target: Target, now: Date) => {
  const streams = await tx.commsStream.findMany({ where: { endpointId: sourceId,
    messages: { some: { providerMessageId: { not: null }, OR: [{ kind: 'inbound' }, { kind: 'outbound', deliveryState: 'sent' }] } } },
    select: { id: true, externalStreamId: true, customerAddress: true } })
  for (const source of streams) {
    const identity = await resolveContactIdentity(tx, target,
      { provider: 'whatsapp', waId: source.externalStreamId, profileName: null }, now)
    const conversation = await tx.commsConversation.create({ data: { organizationId: target.organizationId,
      topic: source.customerAddress, state: 'resolved' } })
    const stream = await tx.commsStream.create({ data: { endpointId: target.id,
      externalStreamId: source.externalStreamId,
      customerAddress: source.customerAddress, identityId: identity?.id,
        conversations: { create: { conversationId: conversation.id } } } })
    await tx.$executeRaw`INSERT INTO comms_messages
      (id, conversation_id, stream_id, provider_message_id, kind, body, occurred_at, imported_at, delivery_state,
       delivered_at, read_at, attachment_summary, whatsapp_media_id, author_user_id)
      SELECT gen_random_uuid(), ${conversation.id}::uuid, ${stream.id}::uuid, provider_message_id, kind, body,
        occurred_at, ${now}, delivery_state, delivered_at, read_at, attachment_summary, whatsapp_media_id, author_user_id
      FROM comms_messages WHERE stream_id = ${source.id}::uuid AND provider_message_id IS NOT NULL
        AND provider_deleted_at IS NULL AND (kind = 'inbound' OR (kind = 'outbound' AND delivery_state = 'sent'))`
    // Only bytes linked to an actually published message acquire the new audience.
    await tx.$executeRaw`UPDATE attachments a SET comms_message_id = published.id
      FROM comms_messages old, comms_messages published
      WHERE a.organization_id = ${target.organizationId}::uuid AND old.id = a.comms_message_id
        AND old.stream_id = ${source.id}::uuid AND published.stream_id = ${stream.id}::uuid
        AND old.provider_message_id = published.provider_message_id`
    const pending = await tx.commsMessage.findMany({ where: { streamId: stream.id, whatsAppMediaId: { not: null } },
      select: { id: true, attachmentSummary: true } })
    for (const message of pending) {
      const entries = CommsStoredAttachmentsSchema.safeParse(message.attachmentSummary)
      if (entries.success && hasPendingCommsAttachment(entries.data)) {
        await queueCommsAttachmentSync(tx, { messageId: message.id, reason: 'arrival' })
      }
    }
    const last = await tx.commsMessage.findFirst({ where: { streamId: stream.id }, orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      select: { occurredAt: true, kind: true } })
    if (last) await tx.commsConversation.update({ where: { id: conversation.id }, data: {
      latestMessageAt: last.occurredAt, oldestNeedsReplyAt: last.kind === 'inbound' ? last.occurredAt : null,
      state: last.kind === 'inbound' ? 'needs_reply' : 'waiting_on_customer' } })
  }
}

export const shareWhatsAppNumber = async (deps: RouteDeps, actor: AuthorizedActionContext,
  input: { id: string; teamId: string; address: string }) => {
  if (input.teamId !== actor.tenant.teamId || !await canShareMailboxInTeam(deps.prisma, actor)) throw new WhatsAppSetupError('MEMBER_REQUIRED')
  const scope = { organizationId: actor.tenant.organizationId, teamId: input.teamId, userId: actor.actor.actorId }
  return deps.prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.id}))`
    await tx.$queryRaw`SELECT id FROM comms_endpoints WHERE id = ${input.id}::uuid FOR UPDATE`
    const source = await tx.commsEndpoint.findFirst({ where: { id: input.id, organizationId: scope.organizationId,
      teamId: scope.teamId, personalOwnerUserId: scope.userId, provider: 'whatsapp', audience: 'personal', address: input.address } })
    if (!source || !await canShareMailboxInTeam(tx, actor)) throw new WhatsAppSetupError('NUMBER_UNAVAILABLE')
    if (source.promotedToEndpointId) return { endpointId: source.promotedToEndpointId }
    const binding = parseWhatsAppConnection(source.whatsappConnection)
    if (!binding?.subscribedAt || !binding.tokenCiphertext || source.status !== 'active' || source.monitorUserId !== scope.userId)
      throw new WhatsAppSetupError('NUMBER_UNAVAILABLE')
    if (await tx.commsMessage.count({ where: { stream: { endpointId: source.id },
      deliveryState: { in: ['dispatching', 'delivery_unknown'] } } })) throw new WhatsAppSetupError('SEND_IN_PROGRESS')
    const targetId = randomUUID()
    const now = new Date()
    await advanceCommsEndpointFences(tx, source.id)
    await tx.commsEndpoint.update({ where: { id: source.id }, data: { status: 'disconnected',
      externalAccountId: 'archived:' + source.id, monitorAuthorityRevision: { increment: 1 },
      whatsappPhoneId: null, whatsappConnection: Prisma.DbNull } })
    const endpoint = await tx.commsEndpoint.create({ data: { id: targetId, organizationId: scope.organizationId,
      teamId: scope.teamId,
      label: source.label, address: source.address, provider: 'whatsapp', externalAccountId: binding.phoneId,
      whatsappPhoneId: binding.phoneId, whatsappConnection: serializeWhatsAppConnection(binding),
      audience: 'team', sharedAt: now, senderActivatedAt: now, senderActivatedByUserId: scope.userId, status: 'active',
      syncHealthCode: 'healthy', monitorUserId: scope.userId, monitorAuthorizationOrigin: await captureCommsSourceAuthority(tx, scope, actor),
      grants: { create: { userId: scope.userId, grantedByUserId: scope.userId, role: 'manager' } } } })
    await publishWhatsAppHistory(tx, source.id, endpoint, now)
    await tx.commsEndpoint.update({ where: { id: source.id }, data: { promotedToEndpointId: targetId } })
    return { endpointId: targetId }
  }, { timeout: 60_000 })
}
