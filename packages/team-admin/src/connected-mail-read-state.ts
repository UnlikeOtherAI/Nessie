import type { PrismaClient } from '@prisma/client'
import { markMailboxMessagesRead, parseMailboxThreadToken } from '@nessie/agent-mail'
import { markGmailMessagesRead } from '@nessie/comms-google'
import { getGoogleCapability } from '@nessie/schemas'
import { safeFetch } from '@nessie/runtime'

import { ConnectedMailError, mailboxForActor, readConnectedMailConversation,
  type Actor, type ConnectedMailDeps } from './connected-mail.js'
import { CommsCredentialCoordinatorError, loadUserGoogleCommsCredential } from './comms-credential-coordinator.js'
import { mailboxDialOptions, mailboxEndpointsFor } from './mailbox-connection-endpoints.js'

/** Only the messages the human actually opened are marked; later arrivals remain unread. */
export const markConnectedMailConversationRead = async (
  prisma: PrismaClient,
  actor: Actor,
  input: { source: 'gmail' | 'mailbox'; accountId: string; threadId: string; messageIds: string[] },
  deps: ConnectedMailDeps,
): Promise<void> => {
  const conversation = await readConnectedMailConversation(prisma, actor, input, deps)
  const visible = new Set(conversation.messages.map((message) => message.id))
  if (input.messageIds.some((id) => !visible.has(id))) throw new ConnectedMailError('NOT_FOUND')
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
    await markGmailMessagesRead((url, init) => (deps.fetchImpl ?? safeFetch)(url, init ?? {}),
      credential.credential.accessToken, input.messageIds)
    return
  }
  const connection = await mailboxForActor(prisma, actor, input.accountId, deps.authorizeSharedMailboxRead)
  const token = parseMailboxThreadToken(input.threadId, {
    accountId: input.accountId, folder: 'INBOX', secret: deps.threadTokenSecret ?? '',
  })
  const uids = input.messageIds.map(Number)
  if (!token?.uidValidity || uids.some((uid) => !Number.isInteger(uid) || uid <= 0 || uid > 0xffffffff)) {
    throw new ConnectedMailError('NOT_FOUND')
  }
  await markMailboxMessagesRead(await mailboxEndpointsFor(prisma, connection, deps.encryptionSecret), {
    folder: token.folder, uidValidity: token.uidValidity, uids,
  }, mailboxDialOptions(deps.threadTokenSecret), async (store) => prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM mailbox_connections WHERE id = ${connection.id}::uuid FOR UPDATE`
    const current = await mailboxForActor(tx as unknown as PrismaClient, actor, input.accountId, deps.authorizeSharedMailboxRead)
    if (current.ownershipRevision !== connection.ownershipRevision || current.ownerUserId !== connection.ownerUserId
      || current.teamId !== connection.teamId) throw new ConnectedMailError('NOT_FOUND')
    await store()
  }))
}
