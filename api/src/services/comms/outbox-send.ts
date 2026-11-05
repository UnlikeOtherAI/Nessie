import { randomUUID } from 'node:crypto'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { ClientsOutboxError, changeClientsOutboxItem, recoverClientsOutboxSend,
  CommsMailboxReplyError, SmsDomainError,
  type CommsSmsRuntime, type ConnectedMailDeps } from '@nessie/team-admin'
import type { RouteDeps } from '../../routes/types.js'
import { maySendFromCommsEndpoint } from './channel-sender.js'
import { startHumanEmailConversation } from './email-start.js'
import { startHumanSmsConversation, humanSmsPrepaid, CommsSmsSendFailure } from './sms-send.js'
import { loadOutboxItem, type OutboxDeps } from './outbox-read.js'

export type OutboxSendDeps = OutboxDeps & Pick<RouteDeps, 'fileService' | 'encryptionKeyRing' | 'authSecret'
  | 'uoaAssuranceResolver'> & { sms: CommsSmsRuntime | null; sendMailbox?: ConnectedMailDeps['sendMailbox'];
    smsPrepaidAuthority?: typeof humanSmsPrepaid }

/** One human Send freezes exactly the revision reviewed. Only this request may enter a provider sender. */
export const sendOutboxItem = async (deps: OutboxSendDeps, actor: AuthorizedActionContext, id: string,
  revision: number) => {
  const { prisma } = deps
  const item = await loadOutboxItem(deps, actor, id)
  if (!await maySendFromCommsEndpoint(prisma, actor, item.endpoint, deps.uoaIdentityDirectory)) {
    throw new ClientsOutboxError(403, 'FORBIDDEN', 'You cannot send from this channel.')
  }
  if (item.status === 'sent' || item.deliveryState === 'sending' || item.deliveryState === 'delivery_unknown') {
    await recoverClientsOutboxSend(prisma, id)
    return
  }
  if (item.channel === 'whatsapp') throw new ClientsOutboxError(409, 'OUTBOX_CHANNEL_UNAVAILABLE',
    'WhatsApp sending is unavailable.')
  const key = randomUUID()
  await changeClientsOutboxItem(prisma, item, revision, { sendKey: key, deliveryState: 'sending',
    deliveryCode: null, sentMessageId: null, sendStartedAt: new Date(), sendByUserId: actor.actor.actorId })
  const authorizeSend = async () => Boolean(await prisma.clientsOutboxItem.findFirst({ where: {
    id, sendKey: key, deliveryState: 'sending', status: 'to_review',
    sendStartedAt: { gt: new Date(Date.now() - 120_000) },
  }, select: { id: true } }))
  const recipient = item.recipient as { address: string }
  try {
    if (item.channel === 'email') {
      await startHumanEmailConversation({ ...deps, authorizeSend, encryptionSecret: deps.encryptionKeyRing,
        threadTokenSecret: deps.authSecret }, actor, { endpointId: item.endpointId, to: recipient.address,
        subject: item.subject ?? '', body: item.body, idempotencyKey: key })
    } else {
      await startHumanSmsConversation({ ...deps, authorizeSend, continueExisting: true,
        prepaidAuthority: deps.smsPrepaidAuthority, assuranceResolver: deps.uoaAssuranceResolver }, actor,
        { endpointId: item.endpointId, to: recipient.address, body: item.body, idempotencyKey: key })
    }
  } catch (error) {
    const receipt = await prisma.commsMessage.findUnique({ where: { clientRequestId: key }, select: { id: true } })
    if (!receipt) {
      await prisma.clientsOutboxItem.updateMany({ where: { id, sendKey: key, deliveryState: 'sending' },
        data: { deliveryState: 'failed', deliveryCode: error instanceof ClientsOutboxError
          || error instanceof CommsMailboxReplyError || error instanceof SmsDomainError
          || error instanceof CommsSmsSendFailure
          ? error.code : 'SEND_UNAVAILABLE' } })
    }
    if (error instanceof CommsMailboxReplyError || error instanceof CommsSmsSendFailure
      || error instanceof SmsDomainError) {
      throw new ClientsOutboxError(error.status, error.code, error.message)
    }
    throw error
  } finally {
    await recoverClientsOutboxSend(prisma, id)
  }
}
