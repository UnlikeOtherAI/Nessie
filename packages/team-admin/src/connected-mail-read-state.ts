import type { PrismaClient } from '@prisma/client'
import { markMailboxMessagesRead, parseMailboxThreadToken } from '@nessie/agent-mail'
import { GmailApiError, markGmailMessagesRead } from '@nessie/comms-google'
import { organiseMicrosoftThreads } from '@nessie/comms-microsoft'
import { getGoogleCapability } from '@nessie/schemas/google-capabilities'
import { safeFetch } from '@nessie/runtime'

import { ConnectedMailError, mailboxForActor, microsoftClient, microsoftCredential, readConnectedMailConversation,
  type Actor, type ConnectedMailDeps } from './connected-mail.js'
import { microsoftFailure } from './connected-mail-core.js'
import { CommsCredentialCoordinatorError } from './comms-credential-coordinator.js'
import { loadUserGoogleCommsCredential } from './comms-account-selection.js'
import { mailboxDialOptions, mailboxEndpointsFor } from './mailbox-connection-endpoints.js'

/**
 * Gmail and IMAP mark exactly the messages the human opened, so later arrivals
 * remain unread. Outlook is marked by conversation, once the opened messages
 * are proven to belong to it.
 */
export const markConnectedMailConversationRead = async (
  prisma: PrismaClient,
  actor: Actor,
  input: { source: 'gmail' | 'mailbox' | 'microsoft'; accountId: string; threadId: string; messageIds: string[]; folder?: string },
  deps: ConnectedMailDeps,
): Promise<void> => {
  const conversation = await readConnectedMailConversation(prisma, actor, input, deps)
  const visible = new Set(conversation.messages.map((message) => message.id))
  if (input.messageIds.some((id) => !visible.has(id))) throw new ConnectedMailError('NOT_FOUND')
  if (input.source === 'microsoft') {
    const credential = await microsoftCredential(prisma, actor, input.accountId, deps, 'mail.write')
    try {
      await organiseMicrosoftThreads(microsoftClient(deps), credential.credential.accessToken,
        { folder: input.folder, threadIds: [input.threadId], action: 'mark_read' })
    } catch (error) {
      throw await microsoftFailure(prisma, credential.id, error, deps)
    }
    return
  }
  if (input.source === 'gmail') {
    const credential = await loadUserGoogleCommsCredential(prisma, {
      capabilityId: 'gmail.modify', connectionId: input.accountId,
      encryptionSecret: deps.encryptionSecret, organizationId: actor.organizationId,
      requiredScopes: getGoogleCapability('gmail.modify').scopes,
      teamId: actor.teamId, userId: actor.userId,
    }).catch((error: unknown) => {
      if (!(error instanceof CommsCredentialCoordinatorError)) throw error
      throw new ConnectedMailError(error.code === 'SCOPE_MISSING' || error.code === 'CAPABILITY_BLOCKED'
        ? 'CAPABILITY_UNSUPPORTED' : error.code === 'NEEDS_REAUTHORIZATION' ? 'NEEDS_REAUTHORIZATION' : 'NOT_FOUND')
    })
    try {
      for (let offset = 0; offset < input.messageIds.length; offset += 50) {
        await markGmailMessagesRead((url, init) => (deps.fetchImpl ?? safeFetch)(url, init ?? {}),
          credential.credential.accessToken, input.messageIds.slice(offset, offset + 50))
      }
    } catch (error) {
      if (error instanceof GmailApiError && error.status === 401) throw new ConnectedMailError('NEEDS_REAUTHORIZATION')
      if (error instanceof GmailApiError && error.scopeMissing) throw new ConnectedMailError('CAPABILITY_UNSUPPORTED')
      throw new ConnectedMailError('PROVIDER_FAILED')
    }
    return
  }
  const connection = await mailboxForActor(prisma, actor, input.accountId, deps.authorizeSharedMailboxRead)
  const token = parseMailboxThreadToken(input.threadId, {
    accountId: input.accountId, folder: input.folder ?? 'INBOX', secret: deps.threadTokenSecret ?? '',
  })
  const uids = input.messageIds.map(Number)
  if (!token?.uidValidity || uids.some((uid) => !Number.isInteger(uid) || uid <= 0 || uid > 0xffffffff)) {
    throw new ConnectedMailError('NOT_FOUND')
  }
  for (let offset = 0; offset < uids.length; offset += 50) {
    await markMailboxMessagesRead(await mailboxEndpointsFor(prisma, connection, deps.encryptionSecret), {
    folder: token.folder, uidValidity: token.uidValidity, uids: uids.slice(offset, offset + 50),
  }, mailboxDialOptions(deps.threadTokenSecret), async (store) => prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM mailbox_connections WHERE id = ${connection.id}::uuid FOR UPDATE`
    const current = await mailboxForActor(tx as unknown as PrismaClient, actor, input.accountId,
      deps.authorizeSharedMailboxRead)
    if (current.ownershipRevision !== connection.ownershipRevision || current.ownerUserId !== connection.ownerUserId
      || current.teamId !== connection.teamId) throw new ConnectedMailError('NOT_FOUND')
    await store()
    }))
  }
}
