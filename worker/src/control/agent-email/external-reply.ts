import { HumanAuthorityDeferredError } from '../../run/human-authority.js'
import { prepareMailboxAuthority, consumeMailboxAuthority, type MailboxAuthorityDeps,
  type PreparedMailboxAuthority } from './original-authority.js'
import { assertFrozenOutboundFiles } from './outbound-attachments.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import { agentMailSourceHash, canReadAgentMailbox } from '@nessie/runtime'

import { FrozenHostedEmailArgsSchema, HostedEmailSourceBindingSchema, SignatureInlineImagesSchema,
  subscriberEmailBindingOf, type FrozenHostedEmailArgs, type SignatureInlineImage } from '@nessie/schemas'
import { assertSubscriberEmailDelivery } from './subscriber-delivery.js'
export { FrozenHostedEmailArgsSchema, FrozenHostedEmailBindingSchema, HostedEmailSourceBindingSchema,
  RequestedHostedEmailArgsSchema, type FrozenHostedEmailArgs } from '@nessie/schemas'

/** The queued row's durable send context: the frozen binding, and the signature pictures the HTML shows by cid. */
export const hostedEmailSendContext = (args: FrozenHostedEmailArgs) => ({
  frozenEmailSend: HostedEmailSourceBindingSchema.strip().parse(args.frozenEmailSend),
  ...(args.inlineImages ? { signatureInlineImages: args.inlineImages } : {}),
})
/** The signature pictures a queued row's send context fixed; undefined when its HTML shows none by cid. */
export const queuedSignatureInlineImages = (sendContext: unknown): SignatureInlineImage[] | undefined => {
  if (!sendContext || typeof sendContext !== 'object' || Array.isArray(sendContext)
    || !('signatureInlineImages' in sendContext)) return undefined
  return SignatureInlineImagesSchema.parse(sendContext.signatureInlineImages)
}

const frozenScope = (mailbox: { organizationId: string; teamId: string }, binding: FrozenHostedEmailArgs['frozenEmailSend']) => {
  const origin = binding.authorizerOrigin
  if (origin && (origin.organizationId !== mailbox.organizationId || origin.teamId !== mailbox.teamId
    || origin.userId !== binding.principalUserId)) throw new HumanAuthorityDeferredError('denied')
  return { organizationId: mailbox.organizationId, teamId: mailbox.teamId, userId: binding.principalUserId,
    ...(origin?.uoaIdentity ? { uoaIdentity: origin.uoaIdentity } : {}) }
}

export const prepareFrozenEmailAuthority = async (
  prisma: PrismaClient, args: FrozenHostedEmailArgs, deps: MailboxAuthorityDeps = {},
): Promise<PreparedMailboxAuthority> => {
  const mailbox = await prisma.agentMailbox.findUnique({ where: { id: args.frozenEmailSend.mailboxId },
    select: { organizationId: true, teamId: true } })
  if (!mailbox) throw new Error('Mailbox permission was revoked.')
  const prepared = await prepareMailboxAuthority(prisma, frozenScope(mailbox, args.frozenEmailSend), deps)
  if (prepared.status !== 'allowed') throw new HumanAuthorityDeferredError(prepared.status)
  return prepared.proof
}

/** Lock the exact source versions through a draft/queue commit. Spam/restore and edited mail cannot race this fence. */
export const lockExternalEmailSources = async (tx: Prisma.TransactionClient, args: FrozenHostedEmailArgs,
  prepared: PreparedMailboxAuthority): Promise<void> => {
  const binding = args.frozenEmailSend
  await tx.$queryRaw(Prisma.sql`
    SELECT id FROM agent_mailboxes WHERE id = ${binding.mailboxId}::uuid FOR UPDATE
  `)
  const mailbox = await tx.agentMailbox.findFirst({ where: { id: binding.mailboxId,
    OR: [{ principalUserId: null }, { principalUserId: binding.principalUserId }],
    enabled: true, canSend: true, status: 'active', retiredAt: null, deletedAt: null },
      select: { id: true, organizationId: true, teamId: true } })
  if (!mailbox) throw new Error('Mailbox permission was revoked.')
  const scope = frozenScope(mailbox, binding)
  const readable = async (mailboxId: string) => {
    const decision = await consumeMailboxAuthority(tx, prepared, scope)
    if (decision.status !== 'allowed') throw new HumanAuthorityDeferredError(
      decision.status === 'denied' ? 'denied' : 'unavailable')
    return canReadAgentMailbox(tx as unknown as PrismaClient, { ...scope, mailboxId },
      { liveEntitlements: decision.entitlements })
  }
  if (!await readable(mailbox.id)) throw new Error('Mailbox access was revoked.')
  for (const source of [...binding.sources].sort((a, b) => a.id.localeCompare(b.id))) {
    const locked = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT id FROM email_messages WHERE id = ${source.id}::uuid
        AND folder IN ('inbox', 'sent') AND deleted_at IS NULL FOR UPDATE
    `)
    const current = locked.length ? await tx.emailMessage.findUnique({ where: { id: source.id },
      select: { mailboxId: true, subject: true, textBody: true, processingVersion: true } }) : null
    if (!current || String(current.processingVersion) !== source.version
      || agentMailSourceHash(current.subject,
        current.textBody) !== source.hash) throw new Error('Email source changed.')
    if (!await readable(current.mailboxId)) throw new Error('Email source access revoked.')
  }
  if (binding.requireAdmission && !binding.sourceMessageId) throw new Error('Missing email admission receipt.')
  if (binding.requireAdmission && binding.sourceMessageId && !await tx.emailMessage.count({
    where: { id: binding.sourceMessageId,
    mailboxId: binding.mailboxId,
    folder: 'inbox', deletedAt: null,
    processing: { admissionState: 'admitted' } } })) throw new Error('Email reply admission was revoked.')
}

/** Revalidate the exact reviewed external reply at the irreversible SES boundary. */
export const assertExternalReplyDelivery = async (prisma: PrismaClient, message: {
  id: string; mailboxId: string; conversationId: string; approvalId: string | null; sentByRunId: string | null;
  toAddresses: unknown; ccAddresses: unknown; bccAddresses: unknown; subject: string; textBody: string;
    sendContext?: unknown; outboundAttachments?: unknown;
}, deps: MailboxAuthorityDeps = {}): Promise<void> => {
  // An agent's email to the people who switched its emails on carries its own proof.
  const subscriber = subscriberEmailBindingOf(message.sendContext)
  if (subscriber) return assertSubscriberEmailDelivery(prisma, message, subscriber, deps)
  const durable = message.sendContext && typeof message.sendContext === 'object' && !Array.isArray(message.sendContext)
    && 'frozenEmailSend' in message.sendContext ? message.sendContext.frozenEmailSend : undefined
  if (message.sentByRunId && !durable) throw new Error('An agent email requires a frozen reviewed draft.')
  if (!message.approvalId) {
    if (durable || message.sentByRunId) throw new Error('An agent email requires explicit human approval.')
    return
  }
  const approval = await prisma.approvalRequest.findUnique({ where: { id: message.approvalId }, select: {
    resumeState: true, status: true, proofConsumedAt: true, runId: true, requiredApproverUserId: true, resolverId: true,
  } })
  const resume = approval?.resumeState
  if (!resume || typeof resume !== 'object' || Array.isArray(resume)) {
    if (durable) throw new Error('Frozen email approval is missing.')
    return
  }
  const rawArgs = resume.args
  if (!rawArgs || typeof rawArgs !== 'object' || Array.isArray(rawArgs) || !('frozenEmailSend' in rawArgs)) {
    if (durable) throw new Error('Frozen email approval is missing.')
    return
  }
  const args = FrozenHostedEmailArgsSchema.parse(rawArgs)
  const binding = args.frozenEmailSend
  assertFrozenOutboundFiles(binding.attachments ?? [], message.outboundAttachments ?? [])
  const run = message.sentByRunId ? await prisma.run.findUnique({ where: { id: message.sentByRunId },
    select: { continuationOfRunId: true, principalUserId: true } }) : null
  const jsonEqual = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right)
  if (!approval || approval.status !== 'approved' || !approval.proofConsumedAt
    || (binding.scope === 'external_draft' && (approval.requiredApproverUserId !== binding.principalUserId
      || approval.resolverId !== binding.principalUserId))
    || (approval.requiredApproverUserId !== null && approval.resolverId !== approval.requiredApproverUserId)
    || run?.continuationOfRunId !== approval.runId
    || (binding.scope === 'external_draft' && run?.principalUserId !== binding.principalUserId)
    || message.mailboxId !== binding.mailboxId ||
      (binding.conversationId !== null && message.conversationId !== binding.conversationId)
    || message.subject !== args.subject || message.textBody !== args.text
    || !jsonEqual(message.toAddresses, args.to) || !jsonEqual(message.ccAddresses, args.cc)
    || !jsonEqual(message.bccAddresses, args.bcc)) throw new Error('External email draft approval changed.')
  if (!durable || !jsonEqual(HostedEmailSourceBindingSchema.parse(durable),
    HostedEmailSourceBindingSchema.strip().parse(binding))) throw new Error('Email send binding changed.')
  if (!jsonEqual(queuedSignatureInlineImages(message.sendContext), args.inlineImages)) {
    throw new Error('Email signature pictures changed.')
  }
  const prepared = await prepareFrozenEmailAuthority(prisma, args, deps)
  await prisma.$transaction((tx) => lockExternalEmailSources(tx, args, prepared))
}
