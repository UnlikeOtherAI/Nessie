import type { PrismaClient } from '@prisma/client'
import { readGmailMailAttachment, GmailApiError } from '@nessie/comms-google'
import { readMailboxMailConversation, readMailboxMessageParts } from '@nessie/agent-mail'
import { MESSAGE_UPLOAD_MAX_BYTES, type ConnectedMailSource } from '@nessie/schemas'

import { ConnectedMailError, gmailCredential, gmailFetch, mailboxForActor,
  type Actor, type ConnectedMailDeps } from './connected-mail.js'
import { mailboxDialOptions, mailboxEndpointsFor, MailboxCredentialMissingError } from './mailbox-connection-endpoints.js'
import { markCommsConnectionNeedsReauthorization } from './comms-credential-coordinator.js'
import { markMailboxNeedsReauthorization } from './mailbox-connection-access.js'
import { mailboxConnectionTestFailure } from './mailbox-connections.js'
import { isPrivateMailboxOwnershipCurrent } from './private-mailbox-transfer.js'

/** Provider bytes are streamed to the person, never copied into Nessie's store. */
export const readConnectedMailAttachment = async (
  prisma: PrismaClient,
  actor: Actor,
  input: { source: ConnectedMailSource; accountId: string; threadId: string; messageId: string;
    attachmentIndex: number; folder?: string },
  deps: ConnectedMailDeps,
): Promise<{ content: Buffer; filename: string; contentType: string }> => {
  let googleConnectionId: string | undefined
  let mailboxConnection: Awaited<ReturnType<typeof mailboxForActor>> | undefined
  try {
    if (input.source === 'gmail') {
      const credential = await gmailCredential(prisma, actor, input.accountId, deps)
      googleConnectionId = credential.id
      const file = await readGmailMailAttachment(gmailFetch(deps), credential.credential.accessToken,
        { ...input, maxBytes: MESSAGE_UPLOAD_MAX_BYTES, sharedHistory: deps.sharedGmailHistory })
      if (!file) throw new ConnectedMailError('NOT_FOUND')
      // Revalidate ownership and provider capability after the network boundary.
      await gmailCredential(prisma, actor, input.accountId, deps)
      return file
    }
    const connection = await mailboxForActor(prisma, actor, input.accountId, deps.authorizeSharedMailboxRead)
    mailboxConnection = connection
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
    await mailboxForActor(prisma, actor, input.accountId, deps.authorizeSharedMailboxRead)
    return { content: part.content, filename: attachment.filename, contentType: attachment.contentType }
  } catch (error) {
    if (error instanceof ConnectedMailError) throw error
    if (error instanceof GmailApiError && error.status === 401 && googleConnectionId) {
      await markCommsConnectionNeedsReauthorization(prisma, googleConnectionId)
      throw new ConnectedMailError('NEEDS_REAUTHORIZATION')
    }
    if (error instanceof GmailApiError && error.scopeMissing) throw new ConnectedMailError('CAPABILITY_UNSUPPORTED')
    if (mailboxConnection && (error instanceof MailboxCredentialMissingError
      || mailboxConnectionTestFailure(error) === 'credential_rejected')) {
      await markMailboxNeedsReauthorization(prisma, mailboxConnection.id, mailboxConnection)
      throw new ConnectedMailError('NEEDS_REAUTHORIZATION')
    }
    if (error instanceof GmailApiError && error.status === 404) throw new ConnectedMailError('NOT_FOUND')
    throw new ConnectedMailError('PROVIDER_FAILED')
  }
}
