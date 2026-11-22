import { readMailboxMessage, normalizeMessageId, replySubject } from '@nessie/agent-mail'
import { mailReplyRecipients, type ConnectedMailMessage } from '@nessie/schemas'
import { listConnectedMailAccounts, readConnectedMailConversation,
  openMailboxEndpoints, mailboxDialOptions } from '@nessie/team-admin'
import { resolveWorkerAtRestKeyRing } from '../../at-rest-key-ring.js'
import { safeFetch } from '@nessie/runtime'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveEffectiveUserId, resolveRunTeamId } from './access.js'
import { useMailbox, runAgainstMailbox } from './mailbox-tool-access.js'
import type { MailComposeSchema } from './mail-compose-card.js'
import type { z } from 'zod'

type ComposeInput = z.infer<typeof MailComposeSchema>
type ReplySource = {
  address: string
  message: Pick<ConnectedMailMessage, 'from' | 'to' | 'cc' | 'replyTo' | 'subject' | 'messageId'>
}
/** Trusted provider-read seam, never a tool argument. Account access is checked before it is called. */
export type ReadComposeReplySource = (
  context: BuiltinToolRuntimeContext, input: ComposeInput, accountId: string,
) => Promise<ReplySource>

export const readComposeReplySource: ReadComposeReplySource = async (context, input, accountId) => {
  const encryptionSecret = resolveWorkerAtRestKeyRing()
  if (input.source === 'mailbox') {
    const mailbox = await useMailbox(context, accountId)
    const message = await runAgainstMailbox(context, mailbox, async () => readMailboxMessage(
      await openMailboxEndpoints(context.prisma, mailbox, encryptionSecret),
      { uid: input.inReplyToUid!, folder: input.folder, uidValidity: input.uidValidity }, mailboxDialOptions(),
    ))
    if (!message) throw new Error('That original email is no longer available. Nothing was sent.')
    return { address: mailbox.connection.address, message: { ...message,
      replyTo: message.replySafety?.replyToAddress } }
  }
  const userId = resolveEffectiveUserId(context)
  if (!userId) throw new Error('Reply all needs the account’s current requester.')
  const actor = { userId,
    gmailAgentId: context.agentId, organizationId: context.channel.organizationId,
    teamId: resolveRunTeamId(context) }
  const account = (await listConnectedMailAccounts(context.prisma, actor, { id: accountId, source: 'gmail' }))
    .find(item => item.source === 'gmail' && item.id === accountId && item.canRead)
  if (!account) throw new Error('That original email is not available to you.')
  const conversation = await readConnectedMailConversation(context.prisma, actor, {
    source: 'gmail', accountId, threadId: input.threadId!,
  }, { encryptionSecret, fetchImpl: (url, init) => safeFetch(url, {
    ...init, signal: init?.signal
      ? AbortSignal.any([init.signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000),
  }) })
  const message = conversation.messages.find(item => item.id === input.replyMessageId)
  if (!message) throw new Error('That original email is no longer available. Nothing was sent.')
  return { address: account.address, message }
}

/** Freeze the actual reply reference and recipient plan in the existing human-reviewed compose card. */
export const prepareReplyAllCompose = async (
  context: BuiltinToolRuntimeContext, input: ComposeInput, accountId: string,
  read: ReadComposeReplySource = readComposeReplySource,
): Promise<ComposeInput> => {
  const { address, message } = await read(context, input, accountId)
  if (!message.messageId || input.inReplyTo
    && normalizeMessageId(input.inReplyTo) !== normalizeMessageId(message.messageId)) {
    throw new Error('The original reply reference changed or is missing. Nothing was sent.')
  }
  const recipients = mailReplyRecipients(message, address, 'all')
  if (!recipients.to.length || recipients.to.length > 50 || recipients.cc.length > 50) {
    throw new Error('Review the original recipients in Mail before composing this reply.')
  }
  return { ...input, ...recipients, inReplyTo: message.messageId,
    subject: input.subject ?? replySubject(message.subject) }
}
