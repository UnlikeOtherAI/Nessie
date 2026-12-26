import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import { canUseTeamSection } from '@nessie/db'
import { attributionFromActorContext, isLiveCommsTeamMember } from '@nessie/runtime'
import { FinanceCurrencySchema, FinanceMoneySchema } from '@nessie/schemas'
import {
  FINANCE_RECEIPT_MAX_BYTES,
  FinanceReceiptMimeSchema,
  financeReceiptFileMatches,
} from '@nessie/schemas/finance-cash'
import {
  checkPolicy,
  createProjectTask,
  createProjectTaskAssignmentAttention,
  linkTaskAttachments,
} from '@nessie/team-admin'
import { z } from 'zod'

import { FETCHED_FILE_MAX_BYTES, fileServiceFor } from '../file-service.js'
import { checkUserFinanceTermsGate } from '../execute/finance-terms-gate.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveActingMember } from './access.js'
import {
  canonicalMailPath,
  CONFIRM_SHARED_FINANCE_ERROR,
  CONFIRM_SHARED_PROJECT_ERROR,
  mailActorFor,
  type MailBridgeDependencies,
  normalizeMime,
  readBridgeAttachmentBytes,
  readBridgeMessages,
  resolveBridgeAccount,
  ThreadLocatorFields,
  validateThreadLocator,
} from './mail-bridge-shared.js'
import { recordPrivateMailRead } from './mail-presentation-access.js'
import { ticketEventAuthorFor } from './ticket-comments.js'
import { assertProjectWriteDestination, projectFor, result } from './ticket-context.js'
import { ticketLineFor } from './ticket-display.js'
import { parentReadableFor } from './ticket-hierarchy-lines.js'
import { throwTaskCreateRefusal } from './ticket-refusals.js'

export {
  CONFIRM_SHARED_FINANCE_ERROR,
  CONFIRM_SHARED_PROJECT_ERROR,
  type MailBridgeDependencies,
} from './mail-bridge-shared.js'
export { runMailCalendarRsvpTool } from './mail-calendar-rsvp-tool.js'

const CreateTicketInputSchema = z.object({
  ...ThreadLocatorFields,
  projectId: z.string().uuid(),
  title: z.string().trim().min(1).max(240).optional(),
  description: z.string().trim().min(1).max(40_000).optional(),
  includeAttachments: z.boolean().optional(),
  confirmSharedProject: z.boolean().optional(),
}).strict().superRefine(validateThreadLocator)

const SendToFinanceInputSchema = z.object({
  ...ThreadLocatorFields,
  messageId: z.string().trim().min(1).max(500).optional(),
  attachmentIndex: z.number().int().min(0).max(99),
  amount: z.string().trim().min(1).max(40).optional(),
  currency: FinanceCurrencySchema.optional(),
  note: z.string().trim().min(1).max(1_000).optional(),
  confirmSharedFinance: z.boolean().optional(),
}).strict().superRefine((input, ctx) => {
  validateThreadLocator(input, ctx)
  if (input.threadId && !input.messageId && !(input.source === 'mailbox' && input.uid !== undefined)) {
    ctx.addIssue({
      code: 'custom',
      message: 'Provide messageId inside the thread (or uid for a mailbox message) alongside attachmentIndex.',
    })
  }
})

/** Create a team project ticket from an entitled email thread across Gmail, M365, or SMTP/IMAP. */
export const runMailCreateTicketTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  deps: MailBridgeDependencies = {},
): Promise<ToolExecutionResult> => {
  const args = CreateTicketInputSchema.parse(input)
  const member = await resolveActingMember(context)
  const actor = mailActorFor(context, member)
  const account = await resolveBridgeAccount(context, actor, args)

  await projectFor(context, member, args.projectId)
  const isPersonalMail = account.scope === 'personal'
  if (isPersonalMail) {
    recordPrivateMailRead(context, member.userId)
  }
  if (isPersonalMail && !args.confirmSharedProject) {
    throw new Error(
      `${CONFIRM_SHARED_PROJECT_ERROR}: Creating a project ticket copies information from a personal `
      + 'email account into a shared project. Ask the person to confirm, then call mail_create_ticket '
      + 'again with confirmSharedProject: true.',
    )
  }
  await assertProjectWriteDestination(context, {
    organizationId: member.organizationId,
    projectId: args.projectId,
    taskUserIds: [],
  })

  const { threadRef, messages } = await readBridgeMessages(context, actor, account, args, deps)
  const latest = messages.at(-1)
  if (!latest) {
    throw new Error('The email thread has no readable messages.')
  }

  const doorwayPath = canonicalMailPath(account.source, account.id, threadRef, args.folder)
  const title = (args.title?.trim() || latest.subject?.trim() || 'Email follow-up').slice(0, 240)
  const senderAndDate = [latest.from, latest.date].filter(Boolean).join(' · ')
  const bodySnippet = latest.text.trim().slice(0, 12_000)
  const detailParts = [
    args.description?.trim() || bodySnippet || null,
    `Source email${senderAndDate ? ` (${senderAndDate})` : ''}: [Open thread in Mail](${doorwayPath})`,
  ].filter((part): part is string => Boolean(part))
  const detail = detailParts.join('\n\n')

  const created = await createProjectTask(context.prisma, {
    rosterDeps: { assuranceResolver: context.uoaAssuranceResolver },
    projectId: args.projectId,
    title,
    detail,
    actorContext: member.actorContext,
    organizationId: member.organizationId,
    teamId: member.teamId,
    createdByUserId: member.userId,
    parentReadable: parentReadableFor(context, member),
    assignmentAttention: createProjectTaskAssignmentAttention,
    ...ticketEventAuthorFor(context),
    ...(context.modelClient
      ? {
          embedding: {
            model: context.modelClient.embeddingModel,
            ...(member.actorContext.actionContext.uoaIdentity
              ? { origin: { userId: member.userId, uoaIdentity: member.actorContext.actionContext.uoaIdentity } }
              : {}),
          },
        }
      : {}),
  })
  if ('error' in created) return throwTaskCreateRefusal(created)

  let linkedAttachmentCount = 0
  if (args.includeAttachments && latest.attachments.length > 0) {
    const fileService = deps.files ?? fileServiceFor(context.prisma)
    const attribution = attributionFromActorContext(context.actorContext)
    const attachmentIds: string[] = []
    let totalBytes = 0
    for (const attachmentMeta of latest.attachments) {
      if (attachmentIds.length >= 10) break
      const loaded = await readBridgeAttachmentBytes(context, actor, account, {
        threadId: args.threadId,
        uid: latest.uid ?? args.uid,
        uidValidity: latest.uidValidity,
        messageId: latest.id,
        attachmentIndex: attachmentMeta.index,
        folder: args.folder,
      }, deps)
      totalBytes += loaded.content.byteLength
      if (totalBytes > FETCHED_FILE_MAX_BYTES) {
        throw new Error(
          `Attachments copied from email into a ticket cannot exceed ${FETCHED_FILE_MAX_BYTES} bytes (25 MiB) in total.`,
        )
      }
      const stored = await fileService.store({
        attribution,
        body: Readable.from([loaded.content]),
        filename: loaded.filename || attachmentMeta.filename,
        mime: loaded.contentType || attachmentMeta.contentType || 'application/octet-stream',
        organizationId: member.organizationId,
        uploaderId: member.userId,
      })
      attachmentIds.push(stored.attachment.id)
    }
    if (attachmentIds.length > 0) {
      const linked = await linkTaskAttachments(
        context.prisma,
        {
          organizationId: member.organizationId,
          teamId: member.teamId,
          userId: member.userId,
          isOrganizationAdmin: member.isOrganizationAdmin,
          ...ticketEventAuthorFor(context),
        },
        { taskId: created.id, attachmentIds },
      )
      if ('attachments' in linked) {
        linkedAttachmentCount = linked.attachments.length
      }
    }
  }

  return result(
    'mail_create_ticket',
    `source=${account.source} projectId=${args.projectId} title="${title}"`,
    `Created ticket (${linkedAttachmentCount} attachment${linkedAttachmentCount === 1 ? '' : 's'} linked)\n`
    + `${await ticketLineFor(context, member, created)}\nSource: [Open thread in Mail](${doorwayPath})`,
  )
}

/** Submit a PDF, JPEG, PNG, or XML attachment (<=10 MiB) from an entitled email into Finance cash receipts. */
export const runMailSendToFinanceTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  deps: MailBridgeDependencies = {},
): Promise<ToolExecutionResult> => {
  const args = SendToFinanceInputSchema.parse(input)
  const member = await resolveActingMember(context)

  if (!await canUseTeamSection(context.prisma, member.actorContext, 'finance')) {
    throw new Error('Finance is not enabled for your access in this team.')
  }
  const termsGate = await checkUserFinanceTermsGate(context.prisma, {
    organizationId: member.organizationId,
    userId: member.userId,
  })
  if (!termsGate.allowed) {
    throw new Error(termsGate.message)
  }
  if (!await isLiveCommsTeamMember(context.prisma, {
    organizationId: member.organizationId,
    teamId: member.teamId,
    userId: member.userId,
    uoaTeamRoles: member.actorContext.actionContext.uoaTeamRoles,
  })) {
    throw new Error('Your current team membership does not permit submitting Finance receipts.')
  }

  for (const action of ['view', 'edit'] as const) {
    const humanPolicy = await checkPolicy(context.prisma, member.actorContext, 'finance_cash', action)
    if (!humanPolicy.allowed) {
      throw new Error('Your role in this team does not permit creating Finance cash receipts.')
    }
    if (context.actorContext.actor.actorType === 'agent') {
      const agentPolicy = await checkPolicy(context.prisma, context.actorContext, 'finance_cash', action)
      if (!agentPolicy.allowed) {
        throw new Error('This agent is not permitted to submit Finance cash receipts in this team.')
      }
    }
  }

  const actor = mailActorFor(context, member)
  const account = await resolveBridgeAccount(context, actor, args)
  const isPersonalMail = account.scope === 'personal'
  if (isPersonalMail) {
    recordPrivateMailRead(context, member.userId)
  }
  if (isPersonalMail && !args.confirmSharedFinance) {
    throw new Error(
      `${CONFIRM_SHARED_FINANCE_ERROR}: Submitting a receipt to Finance copies an email attachment `
      + 'from a personal mailbox into shared team Finance records. Ask the person to confirm, then '
      + 'call mail_send_to_finance again with confirmSharedFinance: true.',
    )
  }

  const loaded = await readBridgeAttachmentBytes(context, actor, account, {
    threadId: args.threadId,
    uid: args.uid,
    messageId: args.messageId ?? (args.uid !== undefined ? String(args.uid) : undefined),
    attachmentIndex: args.attachmentIndex,
    folder: args.folder,
  }, deps)

  if (loaded.content.byteLength === 0 || loaded.content.byteLength > FINANCE_RECEIPT_MAX_BYTES) {
    throw new Error(
      `Finance receipt files must be non-empty and at most ${FINANCE_RECEIPT_MAX_BYTES} bytes (10 MiB). `
      + `This attachment is ${loaded.content.byteLength} bytes.`,
    )
  }

  const mimeParsed = FinanceReceiptMimeSchema.safeParse(normalizeMime(loaded.contentType))
  if (!mimeParsed.success) {
    throw new Error(
      `Unsupported Finance receipt file type "${loaded.contentType}". Only PDF, JPEG, PNG, and XML receipts are supported.`,
    )
  }
  if (!financeReceiptFileMatches(loaded.content, mimeParsed.data)) {
    throw new Error(`Attachment contents do not match the declared ${mimeParsed.data} file type.`)
  }

  const originalSha256 = createHash('sha256').update(loaded.content).digest('hex')
  const book = await context.prisma.financeCashBook.upsert({
    where: {
      organizationId_teamId_entityKey: {
        organizationId: member.organizationId,
        teamId: member.teamId,
        entityKey: 'default',
      },
    },
    create: {
      organizationId: member.organizationId,
      teamId: member.teamId,
      entityKey: 'default',
    },
    update: {},
    select: { id: true, currency: true },
  })

  const duplicate = await context.prisma.financeCashReceipt.findFirst({
    where: {
      bookId: book.id,
      originalSha256,
      voidedAt: null,
    },
    select: { id: true, label: true },
  })
  if (duplicate) {
    throw new Error(
      `This attachment matches existing Finance receipt "${duplicate.label}" (/finance/cash/receipts/${duplicate.id}).`,
    )
  }

  const rawAmount = args.amount?.trim()
  if (!rawAmount || !/[1-9]/.test(rawAmount)) {
    throw new Error('FINANCE_AMOUNT_REQUIRED: Provide a positive decimal amount for the receipt.')
  }
  const currency = FinanceCurrencySchema.parse(args.currency ?? book.currency ?? 'USD')
  const money = FinanceMoneySchema.parse({ currency, amount: rawAmount })

  const fileService = deps.files ?? fileServiceFor(context.prisma)
  const safeFilename = (loaded.filename || 'receipt').replace(/[\\/\u0000-\u001f\u007f]/g, '_').slice(0, 240)
  const stored = await fileService.store({
    attribution: attributionFromActorContext(context.actorContext),
    body: Readable.from([loaded.content]),
    filename: safeFilename,
    mime: mimeParsed.data,
    organizationId: member.organizationId,
    scope: { teamId: member.teamId },
    uploaderId: member.userId,
  })

  const now = new Date()
  const issuedOn = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  const receipt = await context.prisma.financeCashReceipt.create({
    data: {
      bookId: book.id,
      label: (args.note?.trim() || safeFilename).slice(0, 240),
      issuedOn,
      currency: money.currency,
      amount: money.amount,
      filename: safeFilename,
      mime: mimeParsed.data,
      originalSha256,
      storedSha256: stored.contentDigest ?? originalSha256,
      originalAttachmentId: stored.attachment.id,
      changes: {
        create: {
          kind: 'saved',
          revision: 1,
          actorId: member.userId,
        },
      },
    },
    select: { id: true, label: true },
  })

  const receiptPath = `/finance/cash/receipts/${encodeURIComponent(receipt.id)}`
  return {
    inputSummary: `source=${account.source} attachmentIndex=${args.attachmentIndex}`,
    outputPreview: JSON.stringify({
      receiptId: receipt.id,
      label: receipt.label,
      filename: safeFilename,
      mime: mimeParsed.data,
      sizeBytes: loaded.content.byteLength,
      path: receiptPath,
    }),
    toolName: 'mail_send_to_finance',
  }
}
