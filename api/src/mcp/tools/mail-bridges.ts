import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { canUseTeamSection, isSelectedTeam } from '@nessie/db'
import { attributionFromActorContext } from '@nessie/runtime'
import { FinanceCurrencySchema, reviewUrlForMailPresentation } from '@nessie/schemas'
import { FINANCE_RECEIPT_MAX_BYTES, FinanceReceiptMimeSchema } from '@nessie/schemas/finance-cash'
import { publishTaskUpdated, taskTeamScope } from '@nessie/team-admin'
import { z } from 'zod'

import { saveFinanceCash } from '../../services/finance-cash/service.js'
import { financeBookKeyWhere, financeReceiptPath, resolveFinanceEntityKey } from '../../services/finance-entities/scope.js'
import { FinanceCashError } from '../../services/finance-cash/values.js'
import { FinanceNativeAccessError } from '../../services/finance-native-access.js'
import { createHumanTask } from '../../services/tasks.js'
import type { McpToolDefinition } from '../tool-context.js'
import { describeWriteFailure, PROJECT_NOT_REACHABLE, projectAccess } from './boards.js'
import {
  folderSchema,
  isDisallowedExternalFolder,
  MAIL_UNAVAILABLE,
  mailboxIdSchema,
  mailFailureCode,
  normalizeFolderForGrant,
  resolveSealedAttachment,
  resolveSealedThread,
  withMailOp,
} from './mail-shared.js'

const buildTicketDetail = (
  messages: Array<{ from: string | null; receivedAt: string | null; body: string }>,
  mailUrl: string,
  description?: string,
): string => {
  if (description?.trim()) return `${description.trim()}\n\n[Open email thread in Nessie](${mailUrl})`
  const latest = messages.at(-1)
  const preview = (latest?.body ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1200)
  return [
    latest?.from ? `From: ${latest.from}` : null,
    latest?.receivedAt ? `Received: ${latest.receivedAt}` : null,
    preview || null,
    `[Open email thread in Nessie](${mailUrl})`,
  ].filter(Boolean).join('\n\n')
}

export const mailBridgeTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_mail_create_ticket',
    title: 'Create a project ticket from mail',
    effect: 'write',
    description:
      'Create a Nessie Project task prefilled from an email thread. Creating a shared project ticket from a '
      + 'personal mailbox requires confirmSharedProject: true.',
    inputSchema: {
      mailboxId: mailboxIdSchema,
      threadId: z.string().min(1).max(8000),
      folder: folderSchema,
      projectId: z.string().uuid(),
      title: z.string().trim().min(1).max(300).optional(),
      description: z.string().max(20_000).optional(),
      includeAttachments: z.boolean().optional(),
      confirmSharedProject: z.boolean().optional(),
    },
    run: (context, input) => withMailOp(context, 'write', ['mail_read', 'boards_write'], async mail => {
      if (typeof context.prisma.teamSectionRule?.findMany === 'function'
        && !await canUseTeamSection(context.prisma, context.actorContext, 'projects')) {
        return { code: 'TEAM_SECTION_DENIED', error: 'You do not have access to Projects in the selected team.' }
      }
      const grant = (await mail.grants()).find(row => row.grantId === input.mailboxId)
      if (!grant) return MAIL_UNAVAILABLE
      if (isDisallowedExternalFolder(input.folder as string | undefined)) {
        return { code: 'MAIL_FOLDER_UNAVAILABLE', error: 'Draft, spam, and trash folders are excluded.' }
      }
      const project = await projectAccess(context, input.projectId as string)
      if (!project) return { code: 'PROJECT_NOT_FOUND', error: PROJECT_NOT_REACHABLE }
      if (grant.scope === 'personal' && input.confirmSharedProject !== true) {
        return {
          code: 'CONFIRM_SHARED_PROJECT_REQUIRED',
          error: 'Confirm creating a shared project ticket from a personal mailbox with confirmSharedProject: true.',
        }
      }
      const folder = normalizeFolderForGrant(grant, input.folder as string | undefined)
      const resolved = resolveSealedThread(mail, grant, folder, input.threadId as string)
      if (!resolved.ok) return resolved.refusal
      try {
        const conversation = await mail.run(grant, signal =>
          mail.thread(grant, { threadId: resolved.threadId, folder }, signal))
        const attachmentIds: string[] = []
        if (input.includeAttachments && mail.attachment && context.fileService) {
          const latestWithFiles = [...conversation.messages].reverse().find(m => m.attachments.length > 0)
          if (latestWithFiles) {
            for (let index = 0; index < latestWithFiles.attachments.length; index += 1) {
              const file = await mail.run(grant, signal => mail.attachment!(grant, {
                threadId: resolved.threadId,
                messageId: latestWithFiles.id,
                attachmentIndex: index,
                folder,
              }, signal))
              const stored = await context.fileService.store({
                organizationId: context.actorContext.tenant.organizationId,
                uploaderId: context.actorContext.actor.actorId,
                attribution: attributionFromActorContext(context.actorContext),
                filename: file.filename,
                mime: file.contentType,
                body: Readable.from([file.content]),
                scope: { projectId: input.projectId as string, teamId: mail.teamId },
              })
              attachmentIds.push(stored.attachment.id)
            }
          }
        }
        const remaining = await mail.releaseGrants()
        if (!remaining?.some(row => row.grantId === grant.grantId)) return MAIL_UNAVAILABLE
        const mailPath = reviewUrlForMailPresentation({
          source: grant.source,
          accountId: grant.accountId,
          mode: 'thread',
          threadId: resolved.threadId,
          ...(folder && grant.source !== 'gmail' ? { folder } : {}),
        })
        const latest = conversation.messages.at(-1)
        const created = await createHumanTask(context.prisma, {
          rosterDeps: { assuranceResolver: context.uoaAssuranceResolver },
          actorContext: context.actorContext,
          organizationId: context.actorContext.tenant.organizationId,
          createdByUserId: context.actorContext.actor.actorId,
          title: ((input.title as string | undefined) ?? latest?.subject ?? 'Follow up email').slice(0, 300),
          detail: buildTicketDetail(conversation.messages, mailPath, input.description as string | undefined),
          projectId: input.projectId as string,
          ...(attachmentIds.length ? { attachmentIds } : {}),
          origin: context.taskEventOrigin,
        } as Parameters<typeof createHumanTask>[1])
        if ('error' in created) return describeWriteFailure(created)
        if (context.realtime) await publishTaskUpdated(context.realtime, [await taskTeamScope(context.prisma, {
          organizationId: context.actorContext.tenant.organizationId,
          taskId: created.id,
          fallbackTeamId: mail.teamId,
        })], created.id, created.status).catch(() => undefined)
        const ticketUrl = await mail.threadUrl(
          `/projects/${encodeURIComponent(project.id)}?taskId=${created.id}`,
        )
        return {
          taskId: created.id,
          title: created.title,
          projectId: created.projectId,
          status: created.status,
          reviewUrl: await mail.threadUrl(mailPath),
          ticketUrl,
        }
      } catch (error) {
        return { code: mailFailureCode(error), error: 'Could not create ticket from email thread.' }
      }
    }),
  },
  {
    name: 'nessie_mail_send_to_finance',
    title: 'Send a mail receipt to Finance',
    effect: 'write',
    description:
      'Submit an email invoice or receipt attachment (PDF, JPEG, PNG, or XML up to 10 MiB) directly into Nessie '
      + 'Finance. Sending from a personal mailbox requires confirmSharedFinance: true.',
    inputSchema: {
      mailboxId: mailboxIdSchema,
      attachmentRef: z.string().min(1).max(4000).optional(),
      threadId: z.string().min(1).max(8000).optional(),
      messageId: z.string().min(1).max(500).optional(),
      attachmentIndex: z.number().int().min(0).max(99).optional(),
      folder: folderSchema,
      amount: z.string().trim().min(1).max(40).optional(),
      currency: FinanceCurrencySchema.optional(),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      note: z.string().max(1000).optional(),
      confirmSharedFinance: z.boolean().optional(),
    },
    run: (context, input) => withMailOp(context, 'write', ['mail_read', 'finance_write'], async mail => {
      if (!mail.attachment) return { code: 'CAPABILITY_UNSUPPORTED', error: 'Attachment reading is unavailable.' }
      if (!isSelectedTeam(mail.teamId)) {
        return { code: 'TEAM_REQUIRED', error: 'Choose a team before sending an invoice to Finance.' }
      }
      const grant = (await mail.grants()).find(row => row.grantId === input.mailboxId)
      if (!grant) return MAIL_UNAVAILABLE
      if (grant.scope === 'personal' && input.confirmSharedFinance !== true) {
        return {
          code: 'CONFIRM_SHARED_FINANCE_REQUIRED',
          error:
            'Confirm sending an attachment from a personal mailbox to team Finance '
            + 'with confirmSharedFinance: true.',
        }
      }
      let target: { threadId: string; messageId: string; attachmentIndex: number; folder?: string } | undefined
      if (typeof input.attachmentRef === 'string') {
        const opened = resolveSealedAttachment(mail, grant, input.attachmentRef)
        if (opened) target = { ...opened, folder: opened.folder ?? undefined }
      } else if (typeof input.threadId === 'string' && typeof input.messageId === 'string'
        && typeof input.attachmentIndex === 'number') {
        const folder = normalizeFolderForGrant(grant, input.folder as string | undefined)
        const thread = resolveSealedThread(mail, grant, folder, input.threadId)
        if (thread.ok) {
          target = {
            threadId: thread.threadId,
            messageId: input.messageId,
            attachmentIndex: input.attachmentIndex,
            folder,
          }
        }
      }
      if (!target || isDisallowedExternalFolder(target.folder)) {
        return { code: 'search_again', error: 'Read the mail thread again for a valid attachmentRef.' }
      }
      try {
        const file = await mail.run(grant, signal => mail.attachment!(grant, target!, signal))
        const remaining = await mail.releaseGrants()
        if (!remaining?.some(row => row.grantId === grant.grantId)) return MAIL_UNAVAILABLE
        const mime = FinanceReceiptMimeSchema.safeParse(file.contentType)
        if (!mime.success) {
          return { code: 'FINANCE_UNSUPPORTED_ATTACHMENT', error: 'Finance accepts PDF, JPEG, PNG, or XML files.' }
        }
        if (file.content.byteLength > FINANCE_RECEIPT_MAX_BYTES) {
          return { code: 'FINANCE_ATTACHMENT_TOO_LARGE', error: 'Receipt files must be 10 MiB or smaller.' }
        }
        // The receipt goes to the team's default business. It is resolved once, so the currency, the save
        // and the link all name the same business.
        const team = { organizationId: context.actorContext.tenant.organizationId, teamId: mail.teamId }
        const business = await resolveFinanceEntityKey(context.prisma, team)
        const book = await context.prisma.financeCashBook.findUnique({
          where: financeBookKeyWhere({ ...team, entityKey: business.entityKey }),
          select: { currency: true },
        })
        const noteText = typeof input.note === 'string' ? input.note : undefined
        const noteAmount = noteText?.match(/\b([1-9]\d*(?:\.\d{1,2})?|0\.\d*[1-9]\d*)\b/)?.[1]
        const amount = (typeof input.amount === 'string' ? input.amount.trim() : undefined) ?? noteAmount
        if (!amount || !/[1-9]/.test(amount)) {
          return {
            code: 'FINANCE_AMOUNT_REQUIRED',
            error: 'Pass a positive amount (e.g. "125.00") after reading the invoice or receipt.',
          }
        }
        const currency = (typeof input.currency === 'string' ? input.currency : undefined)
          ?? book?.currency ?? 'USD'
        const date = typeof input.date === 'string' ? input.date : new Date().toISOString().slice(0, 10)
        const saved = await saveFinanceCash(
          context.prisma,
          context.actorContext,
          randomUUID(),
          {
            action: 'receipt',
            label: (noteText?.trim() || file.filename).slice(0, 240),
            date,
            money: { currency: currency as never, amount },
            supplierId: null,
            filename: file.filename.slice(0, 240),
            mime: mime.data,
            original: file.content.toString('base64'),
          },
          context.fileService,
          undefined,
          business,
        )
        const path = financeReceiptPath(saved.resultId, business.entityId)
        return { receiptId: saved.resultId, key: saved.key, path, reviewUrl: await mail.threadUrl(path) }
      } catch (error) {
        if (error instanceof FinanceNativeAccessError) {
          return { code: 'FORBIDDEN', error: 'Finance access is required in the selected team.' }
        }
        if (error instanceof FinanceCashError) {
          return { code: `FINANCE_${error.code.toUpperCase()}`, error: error.message }
        }
        return { code: mailFailureCode(error), error: 'Attachment could not be sent to Finance.' }
      }
    }),
  },
  {
    name: 'nessie_mail_calendar_rsvp',
    title: 'Respond to a mail calendar invite',
    effect: 'write',
    openWorld: true,
    description:
      'Respond (accept, tentative, or decline) to a parsed .ics calendar invitation inside a mail thread '
      + 'with conflict preview.',
    inputSchema: {
      mailboxId: mailboxIdSchema,
      threadId: z.string().min(1).max(8000),
      messageId: z.string().min(1).max(500),
      inviteUid: z.string().min(1).max(500).optional(),
      response: z.enum(['accept', 'tentative', 'decline']),
      folder: folderSchema,
    },
    run: (context, input) => withMailOp(context, 'write', ['mail_read', 'calendar_write'], async mail => {
      if (!mail.actions) return { code: 'CAPABILITY_UNSUPPORTED', error: 'Calendar RSVP is unavailable.' }
      const grant = (await mail.grants()).find(row => row.grantId === input.mailboxId)
      if (!grant) return MAIL_UNAVAILABLE
      if (isDisallowedExternalFolder(input.folder as string | undefined)) {
        return { code: 'MAIL_FOLDER_UNAVAILABLE', error: 'Draft, spam, and trash folders are excluded.' }
      }
      const folder = normalizeFolderForGrant(grant, input.folder as string | undefined)
      const resolved = resolveSealedThread(mail, grant, folder, input.threadId as string)
      if (!resolved.ok) return resolved.refusal
      try {
        const result = await mail.run(grant, signal => mail.actions!.calendarRsvp(
          grant,
          {
            threadId: resolved.threadId,
            messageId: input.messageId as string,
            inviteUid: input.inviteUid as string | undefined,
            response: input.response as 'accept' | 'tentative' | 'decline',
            folder,
            allowImipSend: context.scopes.includes('mail_send'),
          },
          context.scopes.includes('calendar_read') ? context.calendar?.week : undefined,
          signal,
        ))
        const remaining = await mail.releaseGrants()
        if (!remaining?.some(row => row.grantId === grant.grantId)) return MAIL_UNAVAILABLE
        return result
      } catch (error) {
        return { code: mailFailureCode(error), error: 'Calendar invitation response failed.' }
      }
    }),
  },
]
