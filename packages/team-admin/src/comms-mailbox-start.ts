import type { CommsReplyClaimInput } from './comms-reply-admission.js'
import { privateOutboxSource } from './outbox/private-email-senders.js'
import { sharedMailboxIsActive } from './comms-endpoint-monitor.js'
import { resolveEmailBodyMedia } from './email-media-resolve.js'
import type { PrismaClient } from '@prisma/client'
import { CommsMailboxReplyError, sendCommsMailboxFirstMessage,
  type CommsMailboxReplyInput } from './comms-mailbox-reply.js'
import type { ConnectedMailSendDeps } from './connected-mail.js'
import { CommsEmailStartInputSchema, ConnectedMailComposeInputSchema } from '@nessie/schemas'

type StartInput = Pick<CommsReplyClaimInput, 'admitOutboxClaim'> & Omit<CommsMailboxReplyInput,
  'conversationId' | 'streamId' | 'inReplyToMessageId'
  | 'expectedRevision' | 'expectedSendFenceRevision' | 'coveredMessageIds' | 'replyCoverage' | 'author'> & {
  endpointId: string; teamId: string; to: string; additionalTo?: string[]; cc?: string[]
  subject: string; author: { kind: 'person'; userId: string }
}

/** Open a human-authored email, retaining the exact send key and existing mailbox delivery authority. */
export const startCommsMailboxConversation = async (
  prisma: PrismaClient, input: StartInput, deps: ConnectedMailSendDeps,
) => {
  const validated = CommsEmailStartInputSchema.parse({ endpointId: input.endpointId, to: input.to,
    subject: input.subject, body: input.body, idempotencyKey: input.idempotencyKey })
  const to = ConnectedMailComposeInputSchema.shape.to.safeParse([validated.to, ...(input.additionalTo ?? [])])
  const cc = ConnectedMailComposeInputSchema.shape.cc.safeParse(input.cc)
  if (!to.success || !cc.success) throw new CommsMailboxReplyError(400, 'ADDRESS_INVALID', 'Invalid email recipient')
  input = { ...input, ...validated, additionalTo: to.data.slice(1), cc: cc.data }
  if (!await input.authorize()) throw new CommsMailboxReplyError(403, 'FORBIDDEN', 'Sending is unavailable')
  const opened = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'comms-email-start:' + input.idempotencyKey}))`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.endpointId}))`
    const endpoint = await tx.commsEndpoint.findFirst({ where: { id: input.endpointId,
      organizationId: input.organizationId, teamId: input.teamId, provider: 'email', status: 'active' },
      include: { mailboxConnection: true, gmailConnection: { select: { ownerUserId: true, teamId: true,
        status: true, providerAccountId: true } } } })
    if (!endpoint || (!sharedMailboxIsActive(endpoint) &&
      (!input.outboxItemId || !await privateOutboxSource(tx, endpoint, input.author.userId)))
      || !await input.authorize()) {
      throw new CommsMailboxReplyError(409, 'REPLY_UNAVAILABLE', 'Sending is unavailable')
    }
    const previous = await tx.commsMessage.findUnique({ where: { clientRequestId: input.idempotencyKey },
      include: { stream: { include: { conversations: true } } } })
    let stream = previous?.stream ?? await tx.commsStream.findUnique({ where: { endpointId_externalStreamId: {
      endpointId: endpoint.id, externalStreamId: 'outbound:' + input.idempotencyKey } },
    include: { conversations: true } })
    if (stream && (stream.endpointId !== endpoint.id || stream.customerAddress !== input.to
      || stream.subject !== input.subject || (previous && previous.authorUserId !== input.author.userId))) {
      throw new CommsMailboxReplyError(409, 'SEND_KEY_REUSED', 'This send request changed')
    }
    const resolvedBodyMedia = previous || input.bodyMedia === false ? undefined
      : await resolveEmailBodyMedia(tx, { ...input, documentLinks: deps.emailDocumentLinks,
        authority: deps.emailMediaAuthority ?? 'refuse' })
    const outreach = await tx.outboxItem.findFirst({ where: { sendKey: input.idempotencyKey,
      teamId: endpoint.teamId, organizationId: input.organizationId, status: 'sending' }, select: { id: true } })
    stream ??= await tx.commsStream.create({ data: { endpointId: endpoint.id,
      externalStreamId: 'outbound:' + input.idempotencyKey, customerAddress: input.to, subject: input.subject,
      conversations: { create: { conversation: { create: { organizationId: input.organizationId,
        topic: input.subject, state: 'waiting_on_customer', awaitingFirstReply: Boolean(outreach), assignedUserId: input.author.userId } } } },
    }, include: { conversations: true } })
    return { conversationId: stream.conversations[0]!.conversationId, streamId: stream.id, resolvedBodyMedia }
  })
  const conversation = await prisma.commsConversation.findUniqueOrThrow({ where: { id: opened.conversationId },
    select: { revision: true, sendFenceRevision: true } })
  try {
    const sent = await sendCommsMailboxFirstMessage(prisma, { ...input, ...opened, reviewedPrimary: input.to,
      expectedRevision: conversation.revision, expectedSendFenceRevision: conversation.sendFenceRevision }, deps)
    return { ...opened, ...sent, existing: false }
  } catch (error) {
    if (!(error instanceof CommsMailboxReplyError) || error.code !== 'DELIVERY_UNKNOWN') throw error
    const message = await prisma.commsMessage.findUniqueOrThrow({ where: { clientRequestId: input.idempotencyKey } })
    return { ...opened, existing: false, messageId: message.id, deliveryState: 'delivery_unknown' }
  }
}
