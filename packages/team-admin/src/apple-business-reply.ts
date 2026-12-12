import type { PrismaClient } from '@prisma/client'
import { appleBusinessAccount, sendAppleBusinessText } from './apple-business-provider.js'
import { claimCommsReply, type CommsReplyClaimInput } from './comms-reply-admission.js'
import { humanMayDispatchReply } from './comms-human-reply.js'
import { recoverCommsReply } from './comms-reply-recovery.js'
import { settleCommsReply } from './comms-reply-settlement.js'

export class AppleReplyError extends Error {
  constructor(readonly code: string) { super(code) }
}

type Input = Omit<CommsReplyClaimInput, 'endpointId' | 'author'> & {
  author: { kind: 'person'; userId: string }
  authorize: () => Promise<boolean>
}

export async function sendAppleBusinessReply(db: PrismaClient, input: Input) {
  const account = appleBusinessAccount()
  if (!account || input.organizationId !== account.organizationId || !input.inReplyToMessageId
    || !await input.authorize()) throw new AppleReplyError('REPLY_UNAVAILABLE')
  if (!input.body.trim() || input.body.length > 3000) throw new AppleReplyError('MESSAGE_TOO_LONG')
  const stream = await db.commsStream.findFirst({ where: { id: input.streamId,
    endpoint: { provider: 'apple_business', externalAccountId: account.businessId, organizationId: account.organizationId,
      teamId: account.teamId, status: 'active' }, conversations: { some: { conversationId: input.conversationId } } } })
  if (!stream || stream.appleClosedAt) throw new AppleReplyError('REPLY_WINDOW_CLOSED')
  const key = input.idempotencyKey
  const previous = await db.commsMessage.findUnique({ where: { clientRequestId: key } })
  if (previous) {
    if (previous.streamId !== stream.id || previous.conversationId !== input.conversationId
      || previous.body !== input.body)
      throw new AppleReplyError('SEND_KEY_REUSED')
    return { messageId: previous.id, deliveryState: await recoverCommsReply(db, key) }
  }
  const claim = await claimCommsReply(db, { ...input, endpointId: stream.endpointId })
  if (claim !== 'claimed') throw new AppleReplyError('CONVERSATION_CHANGED')
  let authorized: boolean
  try {
    authorized = await input.authorize()
  } catch (error) {
    await db.$transaction(tx => settleCommsReply(tx, { clientRequestId: key, deliveryState: 'failed' }))
    throw error
  }
  const admitted = await db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${stream.endpointId}))`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${stream.id}))`
    await tx.$queryRaw`SELECT id FROM comms_conversations WHERE id = ${input.conversationId}::uuid FOR UPDATE`
    const current = await tx.commsConversation.findFirst({ where: { id: input.conversationId,
      sendFenceRevision: input.expectedSendFenceRevision, streams: { some: { stream: { id: stream.id,
        appleClosedAt: null, sendClaimId: key, endpoint: { status: 'active' } } } } } })
    const mayDispatch = authorized && current
      && await humanMayDispatchReply(tx, stream.endpointId, input.author.userId, current.assignedUserId)
      && (!input.admitOutboxClaim || await input.admitOutboxClaim(tx, true))
    const grant = mayDispatch && await tx.commsEndpointGrant.findUnique({ where: {
      endpointId_userId: { endpointId: stream.endpointId, userId: input.author.userId } }, select: { role: true } })
    if (!grant || (grant.role !== 'responder' && grant.role !== 'manager')) {
      await settleCommsReply(tx, { clientRequestId: key, deliveryState: 'failed' })
      return false
    }
    return (await tx.commsMessage.updateMany({ where: { clientRequestId: key, deliveryState: 'pending' },
      data: { dispatchedAt: new Date(), deliveryState: 'dispatching', providerMessageId: key } })).count === 1
  })
  if (!admitted) throw new AppleReplyError('CONVERSATION_CHANGED')
  const outcome = await sendAppleBusinessText(account, stream.externalStreamId, input.body, key)
  await db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${stream.endpointId}))`
    const message = await tx.commsMessage.findUniqueOrThrow({ where: { clientRequestId: key } })
    if (message.deliveryState === 'failed' || message.deliveredAt) return
    await settleCommsReply(tx, { clientRequestId: key, deliveryState: outcome,
      ...(outcome === 'failed' ? { deliveryErrorCode: 'PROVIDER_REJECTED' } : {}) })
  })
  const message = await db.commsMessage.findUniqueOrThrow({ where: { clientRequestId: key } })
  if (message.deliveryState === 'failed') throw new AppleReplyError('PROVIDER_REJECTED')
  return { messageId: message.id, deliveryState: message.deliveryState }
}
