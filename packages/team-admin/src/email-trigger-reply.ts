import { createHash } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { parseInboundEmail, readMailboxMessage } from '@nessie/agent-mail'
import { getGmailMessage } from '@nessie/comms-google'
import { EmailTriggerReplyInputSchema } from '@nessie/schemas'
import type { ConnectedMailDeps } from './connected-mail.js'
import { resolveMailboxForToolCall, openMailboxEndpoints } from './mailbox-connection-access.js'
import { mailboxDialOptions } from './mailbox-connection-endpoints.js'
import { dispatchMailboxSendAction } from './mailbox-send-actions.js'
import { signOutgoingMail } from './email-signature.js'
import { publicEmailHtml } from './email-public-html.js'
import { composeDraftForUser, sendDraftForUser, loadCredential, gmailFetch } from './gmail-drafts.js'
import { EmailTriggerReplyError, type EmailReplyOwner } from './email-trigger-reply-authority.js'
import { prepareEmailTriggerReplyDispatch, type EmailReplyRun } from './email-trigger-reply-dispatch-authority.js'

/** Durable provider-message identity, independent of subject, model call, run or permission renewal. */
export const emailTriggerReplySendKey = (triggerId: string, accountId: string, messageIdentity: string): string => {
  const hex = createHash('sha256').update(JSON.stringify([triggerId, accountId, messageIdentity])).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

export const readEmailReplyProviderFacts = async (prisma: PrismaClient,
  owner: { organizationId: string; teamId: string; userId: string }, accountId: string,
  message: { messageId: string; threadId: string }, deps: ConnectedMailDeps,
) => {
  const credential = await loadCredential(prisma, { ...owner, connectionId: accountId,
    capabilityId: 'gmail.read' }, deps)
  const original = await getGmailMessage(gmailFetch(deps), credential.credential.accessToken, message.messageId)
  if (!original.replyHeaders || original.messageId !== message.messageId || original.threadId !== message.threadId
    || original.replyHeaders.filter(header => header.name.toLowerCase() === 'from').length !== 1
    || original.replyHeaders.some(header => /[\r\n]/.test(header.name + header.value))) {
    throw new EmailTriggerReplyError()
  }
  const facts = await parseInboundEmail(original.replyHeaders.map(header => `${header.name}: ${header.value}`)
    .join('\r\n') + '\r\n\r\n')
  return { subject: original.subject, messageId: original.messageId, threadId: original.threadId,
    rfcMessageId: facts.rfcMessageId, fromAddressCount: facts.fromAddressCount, fromAddress: facts.fromAddress,
    replyToAddress: facts.replyToAddress, classification: facts.classification, toAddresses: facts.toAddresses }
}

/** No recipient, From, CC/BCC, subject or forwarding arguments exist on this capability. */
export const replyToEmailTriggerArrival = async (
  prisma: PrismaClient, run: EmailReplyRun, input: unknown, deps: ConnectedMailDeps,
  assertDisclosure: (permission: Awaited<ReturnType<typeof prepareEmailTriggerReplyDispatch>>,
    current?: { prisma: Prisma.TransactionClient; owner: EmailReplyOwner }) => Promise<void>,
  prepareBody?: (body: string) => Promise<void>,
) => {
  const args = EmailTriggerReplyInputSchema.parse(input)
  const permission = await prepareEmailTriggerReplyDispatch(prisma, run)
  const { scope, payload, owner, triggerId, authorizeDispatch } = permission
  if (args.message.kind !== scope.account.kind) throw new EmailTriggerReplyError()
  await assertDisclosure(permission)
  const authorizeReplyDispatch = <T>(operation: () => Promise<T>): Promise<T> =>
    (async () => {
      // Prepare current document-grant authority immediately before dispatch locks, after provider reads.
      await assertDisclosure(permission)
      return authorizeDispatch(operation, (tx, currentOwner) =>
        assertDisclosure(permission, { prisma: tx, owner: currentOwner }))
    })()
  if (args.message.kind === 'mailbox') {
    const message = args.message
    if (payload['uidValidity'] !== message.uidValidity || payload['folder'] !== message.folder
      || typeof payload['uidFrom'] !== 'number' || typeof payload['uidUntil'] !== 'number'
      || message.uid < payload['uidFrom'] || message.uid >= payload['uidUntil']
      || payload['ownershipRevision'] !== scope.accountRevision || payload['automationExcluded'] === true) {
      throw new EmailTriggerReplyError()
    }
    const mailbox = await resolveMailboxForToolCall(prisma, { organizationId: owner.organizationId,
      teamId: owner.teamId, agentId: run.agentId, effectiveUserId: owner.userId, connectionId: scope.account.id })
    const endpoints = await openMailboxEndpoints(prisma, mailbox, deps.encryptionSecret)
    const original = await (deps.readMailboxMessage ?? readMailboxMessage)(endpoints,
      { uid: message.uid, folder: message.folder, uidValidity: message.uidValidity }, mailboxDialOptions())
    if (!original?.messageId || original.uid !== message.uid || original.uidValidity !== message.uidValidity
      || original.from?.toLowerCase() !== scope.senderAddress || original.replySafety?.fromAddressCount !== 1
      || original.replySafety.classification !== 'normal'
      || original.replySafety.replyToAddress && original.replySafety.replyToAddress !== scope.senderAddress
      || !original.to.some(address => address.toLowerCase() === scope.accountAddress)) {
      throw new EmailTriggerReplyError()
    }
    const key = emailTriggerReplySendKey(triggerId, scope.account.id,
      JSON.stringify([message.folder, message.uidValidity, message.uid, original.messageId]))
    await prepareBody?.(args.text)
    const signed = await signOutgoingMail(prisma, { organizationId: owner.organizationId, kind: 'mailbox',
      mailboxId: mailbox.connection.id, address: mailbox.connection.address,
      author: { kind: 'agent', agentId: run.agentId }, body: args.text, teamId: owner.teamId,
      mediaAuthority: deps.emailMediaAuthority ?? 'refuse', documentLinks: deps.emailDocumentLinks })
    return dispatchMailboxSendAction(prisma, { clientRequestId: key, connection: mailbox.connection,
      organizationId: owner.organizationId, ownerUserId: owner.userId, automaticReply: true, html: signed.html,
      inlineImages: signed.inlineImages,
      mail: { idempotencyKey: key, to: [scope.senderAddress], subject: original.subject,
        body: signed.text, inReplyTo: original.messageId } }, { ...deps, authorizeDispatch: authorizeReplyDispatch })
  }
  const message = args.message
  if (payload['messageId'] !== message.messageId || payload['threadId'] !== message.threadId
    || payload['automationExcluded'] === true) throw new EmailTriggerReplyError()
  const facts = await readEmailReplyProviderFacts(prisma, owner, scope.account.id, message, deps)
  if (!facts.rfcMessageId || facts.fromAddressCount !== 1 || facts.fromAddress !== scope.senderAddress
    || facts.replyToAddress && facts.replyToAddress !== scope.senderAddress || facts.classification !== 'normal'
    || !facts.toAddresses.includes(scope.accountAddress)) throw new EmailTriggerReplyError()
  const key = emailTriggerReplySendKey(triggerId, scope.account.id,
    JSON.stringify([message.threadId, message.messageId]))
  const settled = await prisma.gmailDraftAction.findUnique({ where: {
    connectionId_clientRequestId: { connectionId: scope.account.id, clientRequestId: key },
  } })
  if (settled?.state === 'sent') return { status: 'sent' as const, actionId: settled.id }
  await prepareBody?.(args.text)
  const signed = await signOutgoingMail(prisma, { organizationId: owner.organizationId, teamId: owner.teamId,
    kind: 'comms', mailboxId: scope.account.id, address: scope.accountAddress,
    author: { kind: 'agent', agentId: run.agentId }, body: args.text,
    mediaAuthority: deps.emailMediaAuthority ?? 'refuse', documentLinks: deps.emailDocumentLinks })
  const automaticReplyHtml = await publicEmailHtml(prisma, owner.organizationId, signed)
  const gmailDeps = { ...deps, automaticReply: true as const, automaticReplyHtml }
  const draft = await composeDraftForUser(prisma, { organizationId: owner.organizationId, teamId: owner.teamId,
    userId: owner.userId, connectionId: scope.account.id, idempotencyKey: key, providerThreadId: message.threadId,
    signatureAuthor: { kind: 'agent', agentId: run.agentId },
    message: { to: [scope.senderAddress], subject: facts.subject, body: signed.text,
      inReplyTo: facts.rfcMessageId, references: [facts.rfcMessageId] } }, gmailDeps)
  return sendDraftForUser(prisma, { organizationId: owner.organizationId, teamId: owner.teamId,
    userId: owner.userId, connectionId: scope.account.id, draftActionId: draft.id,
    expectedFingerprint: draft.contentFingerprint },
  { ...gmailDeps, authorizeDispatch: authorizeReplyDispatch })
}
