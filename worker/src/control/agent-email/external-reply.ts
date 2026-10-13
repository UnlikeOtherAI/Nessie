import { Prisma, type PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { agentMailSourceHash, canReadAgentMailbox } from '@nessie/runtime'

export const RequestedHostedEmailArgsSchema = z.object({
  to: z.array(z.string()).optional(), cc: z.array(z.string()).optional(), bcc: z.array(z.string()).optional(),
  subject: z.string().optional(), text: z.string().min(1).max(100_000),
}).strict()

/** Never accepted from model arguments; only the authorizer or external bridge constructs this binding. */
export const FrozenHostedEmailBindingSchema = z.object({
    scope: z.enum(['agent_send', 'external_draft']), requireAdmission: z.boolean(),
    originalArgs: RequestedHostedEmailArgsSchema,
    version: z.literal(1), mailboxId: z.string().uuid(), conversationId: z.string().uuid().nullable(),
    principalUserId: z.string().uuid(), sourceMessageId: z.string().uuid().nullable(),
    sources: z.array(z.object({ id: z.string().uuid(), version: z.string(), hash: z.string() }).strict()).max(200),
}).strict()

export const FrozenHostedEmailArgsSchema = z.object({
  to: z.array(z.string().email()).min(1), cc: z.array(z.string().email()), bcc: z.array(z.string().email()),
  subject: z.string().min(1), text: z.string().min(1).max(100_000),
  frozenEmailSend: FrozenHostedEmailBindingSchema,
}).strict()
export type FrozenHostedEmailArgs = z.infer<typeof FrozenHostedEmailArgsSchema>

/** Lock the exact source versions through a draft/queue commit. Spam/restore and edited mail cannot race this fence. */
export const lockExternalEmailSources = async (tx: Prisma.TransactionClient, args: FrozenHostedEmailArgs): Promise<void> => {
  const binding = args.frozenEmailSend
  const mailbox = await tx.agentMailbox.findFirst({ where: { id: binding.mailboxId,
    OR: [{ principalUserId: null }, { principalUserId: binding.principalUserId }],
    enabled: true, canSend: true, status: 'active', retiredAt: null, deletedAt: null }, select: { id: true, organizationId: true, teamId: true } })
  if (!mailbox) throw new Error('Mailbox permission was revoked.')
  for (const source of binding.sources) {
    const locked = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT id FROM email_messages WHERE id = ${source.id}::uuid
        AND folder <> 'spam' AND deleted_at IS NULL FOR UPDATE
    `)
    const current = locked.length ? await tx.emailMessage.findUnique({ where: { id: source.id },
      select: { mailboxId: true, subject: true, textBody: true, processingVersion: true } }) : null
    if (!current || String(current.processingVersion) !== source.version
      || agentMailSourceHash(current.subject, current.textBody) !== source.hash) throw new Error('Email source changed.')
    if (!await canReadAgentMailbox(tx as unknown as PrismaClient, { mailboxId: current.mailboxId,
      organizationId: mailbox.organizationId, teamId: mailbox.teamId, userId: binding.principalUserId })) throw new Error('Email source access revoked.')
  }
  if (binding.requireAdmission && !await tx.emailMessage.count({ where: { id: binding.sourceMessageId, mailboxId: binding.mailboxId,
    folder: 'inbox', deletedAt: null,
    processing: { admissionState: 'admitted' } } })) throw new Error('Email reply admission was revoked.')
}

/** Revalidate the exact reviewed external reply at the irreversible SES boundary. */
export const assertExternalReplyDelivery = async (prisma: PrismaClient, message: {
  id: string; mailboxId: string; conversationId: string; approvalId: string | null; sentByRunId: string | null;
  toAddresses: unknown; ccAddresses: unknown; bccAddresses: unknown; subject: string; textBody: string; sendContext?: unknown;
}): Promise<void> => {
  const durable = message.sendContext && typeof message.sendContext === 'object' && !Array.isArray(message.sendContext)
    && 'frozenEmailSend' in message.sendContext ? message.sendContext.frozenEmailSend : undefined
  if (!message.approvalId) {
    if (!durable) return
    const binding = FrozenHostedEmailBindingSchema.parse(durable)
    if (binding.scope === 'external_draft') throw new Error('An external email reply requires approval.')
    if (message.mailboxId !== binding.mailboxId
      || (binding.conversationId && message.conversationId !== binding.conversationId)) throw new Error('Wrong email binding.')
    await prisma.$transaction((tx) => lockExternalEmailSources(tx, { to: [], cc: [], bcc: [], subject: message.subject,
      text: message.textBody, frozenEmailSend: binding }))
    return
  }
  const approval = await prisma.approvalRequest.findUnique({ where: { id: message.approvalId }, select: {
    resumeState: true, status: true, proofConsumedAt: true, runId: true, requiredApproverUserId: true, resolverId: true,
  } })
  const resume = approval?.resumeState
  if (!resume || typeof resume !== 'object' || Array.isArray(resume)) return
  const rawArgs = resume.args
  if (!rawArgs || typeof rawArgs !== 'object' || Array.isArray(rawArgs) || !('frozenEmailSend' in rawArgs)) return
  const args = FrozenHostedEmailArgsSchema.parse(rawArgs)
  const binding = args.frozenEmailSend
  const run = message.sentByRunId ? await prisma.run.findUnique({ where: { id: message.sentByRunId },
    select: { continuationOfRunId: true, principalUserId: true } }) : null
  const jsonEqual = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right)
  if (!approval || approval.status !== 'approved' || !approval.proofConsumedAt
    || approval.requiredApproverUserId !== binding.principalUserId || approval.resolverId !== binding.principalUserId
    || run?.continuationOfRunId !== approval.runId
    || (binding.scope === 'external_draft' && run?.principalUserId !== binding.principalUserId)
    || message.mailboxId !== binding.mailboxId || (binding.conversationId !== null && message.conversationId !== binding.conversationId)
    || message.subject !== args.subject || message.textBody !== args.text
    || !jsonEqual(message.toAddresses, args.to) || !jsonEqual(message.ccAddresses, args.cc)
    || !jsonEqual(message.bccAddresses, args.bcc)) throw new Error('External email draft approval changed.')
  if (durable && JSON.stringify(durable) !== JSON.stringify(binding)) throw new Error('Email send binding changed.')
  await prisma.$transaction((tx) => lockExternalEmailSources(tx, args))
}
