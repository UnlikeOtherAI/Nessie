import { loadRunEmailAttachments } from '../pa-tools/email-attachments.js'
import type { AttachmentReadContext } from '../pa-tools/attachment-read-access.js'
import { outboundFileManifest } from '../../control/agent-email/outbound-attachments.js'
import { fileServiceFor } from '../file-service.js'
import type { HumanAuthorityAdmission, FileService } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import { AGENT_EMAIL_SEND_TOPIC, type AuthorizedActionContext, type UoaSessionIdentity } from '@nessie/schemas'
import { consumeToolApprovalProof, verifyToolApprovalProof } from '@nessie/team-admin'
import { queueOutboundEmail } from '../../control/agent-email/outbound.js'
import { hostedEmailSendContext, lockExternalEmailSources, prepareFrozenEmailAuthority } from
  '../../control/agent-email/external-reply.js'
import type { HostedEmailSendCapability } from './hosted-email-send.js'
import type { RunMailbox } from '../pa-tools/agent-email-context.js'
import { hashJsonValue } from '../tool-util.js'

/** One durable send row, consumed proof and queue wake commit together. Exact retries adopt that row. */
export const queueHostedEmailSend = async (prisma: PrismaClient, input: {
  capability: HostedEmailSendCapability; mailbox: RunMailbox; organizationId: string; runId: string;
    uoaIdentity?: UoaSessionIdentity; humanAuthorityAdmission?: HumanAuthorityAdmission;
    actorContext?: AuthorizedActionContext; files?: FileService; attachmentContext?: AttachmentReadContext;
}) => {
  const { capability, mailbox, organizationId, runId } = input
  if (!capability.approval) throw new Error('An agent email requires explicit human approval.')
  const files = input.files ?? fileServiceFor(prisma)
  const { args, approval, sendKey } = capability
  const binding = args.frozenEmailSend
  const authority = { humanAuthorityAdmission: input.humanAuthorityAdmission,
    actorContext: input.actorContext ?? input.attachmentContext?.actorContext }
  if (mailbox.id !== binding.mailboxId || !mailbox.canSend) throw new Error('Mailbox sending was revoked.')
  const existing = await prisma.emailMessage.findUnique({ where: { sendKey }, select: { id: true,
    mailboxId: true, approvalId: true, conversationId: true, subject: true, textBody: true, htmlBody: true,
    toAddresses: true, ccAddresses: true, bccAddresses: true, sendContext: true,
    outboundAttachments: true, deliveryState: true } })
  const same = (a: unknown, b: unknown) => hashJsonValue(a) === hashJsonValue(b)
  if (existing && (existing.mailboxId !== binding.mailboxId || existing.approvalId !== (approval?.id ?? null)
    || (binding.conversationId !== null && existing.conversationId !== binding.conversationId)
    || existing.subject !== args.subject || existing.textBody !== args.text
    || (existing.htmlBody ?? undefined) !== args.html
    || !same(existing.toAddresses, args.to) || !same(existing.ccAddresses, args.cc)
    || !same(existing.bccAddresses, args.bcc) || !same(existing.sendContext, hostedEmailSendContext(args)))) {
    throw new Error('The queued email differs from its frozen send.')
  }
  const job = (id: string) => ({ idempotencyKey: `agent-email:send:${id}`, topic: AGENT_EMAIL_SEND_TOPIC,
    payload: { emailMessageId: id, organizationId } })
  if (existing) {
    if (approval && !approval.consumed) throw new Error('The queued draft lacks a consumed approval.')
    const prepared = await prepareFrozenEmailAuthority(prisma, args, authority)
    await prisma.$transaction(async (tx) => {
      await lockExternalEmailSources(tx, args, prepared)
      await enqueueQueueJob(tx, job(existing.id))
    })
    return existing
  }
  if (args.attachmentIds?.length && !input.attachmentContext) throw new Error('No authorized attachment context.')
  const attachments = input.attachmentContext
    ? await loadRunEmailAttachments(input.attachmentContext, args.attachmentIds, files) : []
  if (!same(outboundFileManifest(attachments).map(({ snapshotId: _snapshotId, ...entry }) => entry),
    binding.attachments ?? [])) throw new Error('Frozen email attachments changed.')
  let prepared: Awaited<ReturnType<typeof prepareFrozenEmailAuthority>> | undefined
  const approvalInput = approval ? { approvalId: approval.id, proof: approval.proof,
    continuationRunId: approval.continuationRunId, argsHash: hashJsonValue(args), organizationId,
    toolName: 'email_send' } : null
  return queueOutboundEmail({ prisma, humanAuthorityAdmission: input.humanAuthorityAdmission,
    config: mailbox.config, transport: mailbox.transport, files }, {
    mailboxId: mailbox.id, organizationId, sendKey, runId, uoaIdentity: input.uoaIdentity, approvalId: approval?.id,
    conversationId: binding.conversationId, to: args.to, cc: args.cc, bcc: args.bcc,
    attachments, subject: args.subject, text: args.text, html: args.html, sendContext: hostedEmailSendContext(args),
    beforePrepare: async () => { prepared = await prepareFrozenEmailAuthority(prisma, args, authority) },
    prepare: async (tx) => {
      if (prepared === undefined) throw new Error('Missing live email authority preparation.')
      await lockExternalEmailSources(tx, args, prepared)
      if (approvalInput && (!await verifyToolApprovalProof(tx, approvalInput)
        || !await consumeToolApprovalProof(tx, approvalInput))) throw new Error('Email approval proof is unavailable.')
    },
    onQueued: async (tx, queued) => { await enqueueQueueJob(tx, job(queued.id)) },
  })
}
