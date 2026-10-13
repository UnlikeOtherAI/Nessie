import type { PrismaClient } from '@prisma/client'
import { readGmailMailAttachment, GmailApiError } from '@nessie/comms-google'
import { readMailboxMailConversation, readMailboxMessageParts } from '@nessie/agent-mail'
import { MESSAGE_UPLOAD_MAX_BYTES, type ConnectedMailSource } from '@nessie/schemas'

import { ConnectedMailError, gmailCredential, gmailFetch, mailboxForActor,
  type Actor, type ConnectedMailDeps } from './connected-mail.js'
import { mailboxDialOptions, mailboxEndpointsFor } from './mailbox-connection-endpoints.js'
import { isPrivateMailboxOwnershipCurrent } from './private-mailbox-transfer.js'

/** Provider bytes are streamed to the person, never copied into Nessie's store. */
export const readConnectedMailAttachment = async (
  prisma: PrismaClient,
  actor: Actor,
  input: { source: ConnectedMailSource; accountId: string; threadId: string; messageId: string;
    attachmentIndex: number; folder?: string },
  deps: ConnectedMailDeps,
): Promise<{ content: Buffer; filename: string; contentType: string }> => {
  try {
    if (input.source === 'gmail') {
      const credential = await gmailCredential(prisma, actor, input.accountId, deps)
      const file = await readGmailMailAttachment(gmailFetch(deps), credential.credential.accessToken,
        { ...input, maxBytes: MESSAGE_UPLOAD_MAX_BYTES })
      if (!file) throw new ConnectedMailError('NOT_FOUND')
      // Revalidate ownership and provider capability after the network boundary.
      await gmailCredential(prisma, actor, input.accountId, deps)
      return file
    }
    const connection = await mailboxForActor(prisma, actor, input.accountId)
    const endpoints = await mailboxEndpointsFor(prisma, connection, deps.encryptionSecret)
    const options = mailboxDialOptions(deps.threadTokenSecret)
    const conversation = await readMailboxMailConversation(endpoints, input, options)
    const message = conversation?.messages.find((item) => item.id === input.messageId)
    const attachment = message?.attachments[input.attachmentIndex]
    if (!attachment || conversation?.uidValidity === undefined || !/^\d+$/u.test(input.messageId)) {
      throw new ConnectedMailError('NOT_FOUND')
    }
    const [part] = await readMailboxMessageParts(endpoints, {
      folder: input.folder, uid: Number(input.messageId), uidValidity: conversation.uidValidity,
      indexes: [input.attachmentIndex], maxBytes: MESSAGE_UPLOAD_MAX_BYTES,
    }, options) ?? []
    if (!part || part.status !== 'read') throw new ConnectedMailError('NOT_FOUND')
    if (!await isPrivateMailboxOwnershipCurrent(prisma, connection)) throw new ConnectedMailError('NOT_FOUND')
    await mailboxForActor(prisma, actor, input.accountId)
    return { content: part.content, filename: attachment.filename, contentType: attachment.contentType }
  } catch (error) {
    if (error instanceof ConnectedMailError) throw error
    if (error instanceof GmailApiError && error.status === 404) throw new ConnectedMailError('NOT_FOUND')
    throw new ConnectedMailError('PROVIDER_FAILED')
  }
}
