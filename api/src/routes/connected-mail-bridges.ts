import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { isSelectedTeam } from '@nessie/db'
import { attributionFromActorContext } from '@nessie/runtime'
import {
  ConnectedMailConversationParamsSchema,
  CreateTicketFromMailInputSchema,
  PERSON_MESSAGE_AUTHORSHIP,
  ShareMailToChannelInputSchema,
  buildEntityPath,
  type ConnectedMailConversation,
} from '@nessie/schemas'
import {
  SendMailAttachmentToFinanceInputSchema,
  FINANCE_RECEIPT_MAX_BYTES,
  FinanceReceiptMimeSchema,
  isFinanceReceiptXml,
} from '@nessie/schemas/finance-cash'
import {
  listConnectedMailAccounts,
  publishTaskUpdated,
  readConnectedMailAttachment,
  readConnectedMailConversation,
  taskTeamScope,
  type Actor,
} from '@nessie/team-admin'
import type { FastifyInstance } from 'fastify'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { financeBookKeyWhere, financeReceiptPath, resolveFinanceEntityKey } from '../services/finance-entities/scope.js'
import { taskEventOriginFor } from '../lib/task-event-origin.js'
import { saveFinanceCash } from '../services/finance-cash/service.js'
import { scanCashReceipt } from '../services/finance-cash/receipt-scan.js'
import { FinanceCashError } from '../services/finance-cash/values.js'
import { FinanceNativeAccessError } from '../services/finance-native-access.js'
import { receiptSuggestionDeps } from './finance-cash-receipt-category.js'
import { createThreadMessage, messageEmbeddingForSender } from '../services/message-create.js'
import { ChannelPostForbiddenError } from '../services/channel-posting-policy.js'
import { deliverCreatedMessage } from '../services/message-delivery.js'
import { createHumanTask } from '../services/tasks.js'
import type { RouteDeps } from './types.js'
import { registerConnectedMailCalendarRoutes } from './connected-mail-calendar.js'
import type { createConnectedMailRouteContext } from './connected-mail-route-context.js'

/** What the mail routes share: the route context itself, so its actor carries everything a route may use. */
export type ConnectedMailBridgeOptions = ReturnType<typeof createConnectedMailRouteContext>

const reviewMailPath = (input: { source: string; accountId: string; threadId: string; folder?: string }) =>
  `/channels/inbox/mail/${encodeURIComponent(input.source)}/${encodeURIComponent(input.accountId)}`
  + `/threads/${encodeURIComponent(input.threadId)}`
  + (input.folder ? `?folder=${encodeURIComponent(input.folder)}` : '')

const buildTicketDetail = (
  conversation: ConnectedMailConversation,
  mailUrl: string,
  customDescription?: string,
): string => {
  if (customDescription?.trim()) {
    return `${customDescription.trim()}\n\n[Open email thread in Nessie](${mailUrl})`
  }
  const latest = conversation.messages.at(-1)
  const preview = (latest?.body ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1200)
  return [
    latest?.from ? `From: ${latest.from}` : null,
    latest?.receivedAt ? `Received: ${latest.receivedAt}` : null,
    preview || null,
    `[Open email thread in Nessie](${mailUrl})`,
  ].filter(Boolean).join('\n\n')
}

export const registerConnectedMailBridgeRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  options: ConnectedMailBridgeOptions,
): void => {
  const { prisma, fileService, listAccessibleProjectIds } = deps
  const { actor, requireMutation, fail, serviceDeps, noStore } = options

  const loadAccountAndThread = async (
    mailActor: Actor,
    params: { source: 'gmail' | 'mailbox' | 'microsoft'; accountId: string; threadId: string },
    folder?: string,
  ) => {
    const [account] = await listConnectedMailAccounts(prisma, mailActor, {
      id: params.accountId,
      source: params.source,
    })
    if (!account || !account.canRead) return { account: null, conversation: null }
    const conversation = await readConnectedMailConversation(
      prisma,
      mailActor,
      { ...params, ...(folder ? { folder } : {}) },
      serviceDeps,
    )
    return { account, conversation }
  }

  app.post('/api/v1/comms/mail/accounts/:source/:accountId/threads/:threadId/create-ticket', async (request, reply) => {
    const resolved = actor(request, reply)
    if (!resolved || !requireMutation(request, reply)) return reply
    const params = parseInput(ConnectedMailConversationParamsSchema, request.params, reply, 'params')
    const body = parseInput(CreateTicketFromMailInputSchema, request.body, reply)
    if (!params || !body) return reply
    noStore(reply)
    const accessible = await listAccessibleProjectIds(resolved.context)
    if (!accessible.includes(body.projectId)) {
      return sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
    }
    try {
      const { account, conversation } = await loadAccountAndThread(resolved.mailActor, params, body.folder)
      if (!account || !conversation) {
        return sendApiError(reply, 404, 'NOT_FOUND', 'Mail conversation not found')
      }
      if (account.scope === 'personal' && body.confirmSharedProject !== true) {
        return sendApiError(
          reply,
          409,
          'CONFIRM_SHARED_PROJECT_REQUIRED',
          'Confirm creating a shared project ticket from a personal mailbox conversation.',
        )
      }
      const attachmentIds: string[] = []
      if (body.includeAttachments) {
        const latestWithAttachments = [...conversation.messages].reverse()
          .find((message) => message.attachments.length > 0)
        if (latestWithAttachments) {
          let totalBytes = 0
          const maxBytes = 25 * 1024 * 1024
          for (let index = 0; index < latestWithAttachments.attachments.length; index += 1) {
            if (attachmentIds.length >= 10) break
            const file = await readConnectedMailAttachment(prisma, resolved.mailActor, {
              ...params,
              messageId: latestWithAttachments.id,
              attachmentIndex: index,
              ...(body.folder ? { folder: body.folder } : {}),
            }, serviceDeps)
            totalBytes += file.content.byteLength
            if (totalBytes > maxBytes) {
              return sendApiError(
                reply,
                413,
                'ATTACHMENTS_TOO_LARGE',
                'Attachments copied from email into a ticket cannot exceed 25 MiB in total.',
              )
            }
            const stored = await fileService.store({
              organizationId: resolved.mailActor.organizationId,
              uploaderId: resolved.mailActor.userId,
              attribution: attributionFromActorContext(resolved.context),
              filename: file.filename,
              mime: file.contentType,
              body: Readable.from([file.content]),
              scope: { projectId: body.projectId, teamId: resolved.mailActor.teamId },
            })
            attachmentIds.push(stored.attachment.id)
          }
        }
      }
      const latest = conversation.messages.at(-1)
      const mailUrl = reviewMailPath({ ...params, folder: body.folder })
      const created = await createHumanTask(prisma, {
        rosterDeps: { assuranceResolver: deps.uoaAssuranceResolver },
        actorContext: resolved.context,
        organizationId: resolved.mailActor.organizationId,
        createdByUserId: resolved.mailActor.userId,
        title: (body.title ?? latest?.subject ?? 'Follow up email').slice(0, 300) || 'Follow up email',
        detail: buildTicketDetail(conversation, mailUrl, body.description),
        projectId: body.projectId,
        ...(attachmentIds.length ? { attachmentIds } : {}),
        origin: taskEventOriginFor(request),
      })
      if ('error' in created) {
        return sendApiError(reply, 400, created.error, 'Could not create ticket from email thread')
      }
      await publishTaskUpdated(deps.realtimeHub, [await taskTeamScope(prisma, {
        organizationId: resolved.mailActor.organizationId,
        taskId: created.id,
        fallbackTeamId: resolved.mailActor.teamId,
      })], created.id, created.status).catch(() => undefined)
      return reply.code(201).send(createApiResponse({
        taskId: created.id,
        title: created.title,
        projectId: created.projectId,
        status: created.status,
      }))
    } catch (error) {
      return fail(reply, error)
    }
  })

  app.post('/api/v1/comms/mail/accounts/:source/:accountId/threads/:threadId/send-to-finance', async (request, reply) => {
    const resolved = actor(request, reply)
    if (!resolved || !requireMutation(request, reply)) return reply
    const params = parseInput(ConnectedMailConversationParamsSchema, request.params, reply, 'params')
    const body = parseInput(SendMailAttachmentToFinanceInputSchema, request.body, reply)
    if (!params || !body) return reply
    noStore(reply)
    if (!isSelectedTeam(resolved.mailActor.teamId)) {
      return sendApiError(reply, 409, 'TEAM_REQUIRED', 'Choose a team before sending an invoice to Finance.')
    }
    const [account] = await listConnectedMailAccounts(prisma, resolved.mailActor, {
      id: params.accountId,
      source: params.source,
    })
    if (!account || !account.canRead) {
      return sendApiError(reply, 404, 'NOT_FOUND', 'Mail account is unavailable')
    }
    if (account.scope === 'personal' && body.confirmSharedFinance !== true) {
      return sendApiError(
        reply,
        409,
        'CONFIRM_SHARED_FINANCE_REQUIRED',
        'Confirm sending an attachment from a personal mailbox to team Finance.',
      )
    }
    try {
      const attachment = await readConnectedMailAttachment(prisma, resolved.mailActor, {
        ...params,
        messageId: body.messageId,
        attachmentIndex: body.attachmentIndex,
        ...(body.folder ? { folder: body.folder } : {}),
      }, serviceDeps)
      const mimeParsed = FinanceReceiptMimeSchema.safeParse(attachment.contentType)
      if (!mimeParsed.success) {
        return sendApiError(
          reply,
          415,
          'FINANCE_UNSUPPORTED_ATTACHMENT',
          'Finance accepts PDF, JPEG, or PNG receipts and invoices.',
        )
      }
      if (attachment.content.byteLength > FINANCE_RECEIPT_MAX_BYTES) {
        return sendApiError(reply, 413, 'FINANCE_ATTACHMENT_TOO_LARGE', 'Receipt files must be 10 MiB or smaller.')
      }
      // The receipt goes to the team's default business. It is resolved once, so the currency, the save
      // and the link all name the same business.
      const team = { organizationId: resolved.mailActor.organizationId, teamId: resolved.mailActor.teamId }
      const business = await resolveFinanceEntityKey(prisma, team)
      const book = await prisma.financeCashBook.findUnique({
        where: financeBookKeyWhere({ ...team, entityKey: business.entityKey }),
        select: { currency: true },
      })
      const filename = attachment.filename.slice(0, 240)
      const original = attachment.content.toString('base64')
      let scanned: Awaited<ReturnType<typeof scanCashReceipt>> | null = null
      if (!body.amount && !isFinanceReceiptXml(mimeParsed.data) && deps.config && 'model' in deps.config && deps.config.model) {
        try {
          scanned = await scanCashReceipt(
            receiptSuggestionDeps(deps, request.log),
            resolved.context,
            { filename, mime: mimeParsed.data, original },
          )
        } catch (scanErr) {
          if (scanErr instanceof FinanceNativeAccessError) throw scanErr
        }
      }
      const currency = body.currency ?? scanned?.facts?.money?.currency ?? book?.currency ?? 'USD'
      const noteAmount = body.note?.match(/\b([1-9]\d*(?:\.\d{1,2})?|0\.\d*[1-9]\d*)\b/)?.[1]
      const amount = body.amount ?? scanned?.facts?.money?.amount ?? noteAmount
      if (!amount || !/[1-9]/.test(amount)) {
        return sendApiError(
          reply,
          422,
          'FINANCE_AMOUNT_REQUIRED',
          'Supply a positive invoice or receipt amount, or enable receipt scanning in Finance.',
        )
      }
      const date = body.date ?? scanned?.facts?.date ?? new Date().toISOString().slice(0, 10)
      const scannedVatAmount = !body.amount && scanned?.facts?.money?.currency === currency
        ? scanned?.facts?.vatAmount
        : null
      const key = randomUUID()
      const saved = await saveFinanceCash(
        prisma,
        resolved.context,
        key,
        {
          action: 'receipt',
          label: (body.note?.trim() || filename).slice(0, 240),
          date,
          money: { currency: currency as never, amount },
          ...(scanned?.facts?.supplier ? { merchant: scanned.facts.supplier } : {}),
          ...(scannedVatAmount != null ? { vatAmount: scannedVatAmount } : {}),
          supplierId: null,
          filename,
          mime: mimeParsed.data,
          original,
        },
        fileService,
        undefined,
        business,
      )
      return reply.code(201).send(createApiResponse({
        receiptId: saved.resultId,
        key: saved.key,
        path: financeReceiptPath(saved.resultId, business.entityId),
      }))
    } catch (error) {
      if (error instanceof FinanceNativeAccessError) {
        return sendApiError(reply, 403, 'FORBIDDEN', 'Finance access is required.')
      }
      if (error instanceof FinanceCashError) {
        const status = error.code === 'duplicate_receipt' || error.code === 'conflict' ? 409 : 400
        return sendApiError(reply, status, `FINANCE_${error.code.toUpperCase()}`, error.message)
      }
      return fail(reply, error)
    }
  })

  registerConnectedMailCalendarRoutes(app, deps, options)

  app.post('/api/v1/comms/mail/accounts/:source/:accountId/threads/:threadId/share-channel', async (request, reply) => {
    const resolved = actor(request, reply)
    if (!resolved || !requireMutation(request, reply)) return reply
    const params = parseInput(ConnectedMailConversationParamsSchema, request.params, reply, 'params')
    const body = parseInput(ShareMailToChannelInputSchema, request.body, reply)
    if (!params || !body) return reply
    noStore(reply)
    try {
      const channel = await prisma.channel.findFirst({
        where: {
          id: body.channelId,
          teamId: resolved.mailActor.teamId,
          organizationId: resolved.mailActor.organizationId,
          archivedAt: null,
          OR: [
            { visibility: 'public', systemChannelType: { not: 'client_channel' } },
            { members: { some: { userId: resolved.mailActor.userId } } },
          ],
        },
        select: {
          id: true,
          visibility: true,
          systemChannelType: true,
          type: true,
          members: { select: { userId: true } },
          threads: {
            where: {
              agentId: null,
              ...(body.threadId ? { id: body.threadId } : {}),
            },
            orderBy: { createdAt: 'asc' },
            take: 1,
            select: { id: true },
          },
        },
      })
      const targetThreadId = channel?.threads[0]?.id
      if (!channel || !targetThreadId) {
        return sendApiError(reply, 404, 'CHANNEL_NOT_FOUND', 'Channel or thread not found')
      }
      const { account, conversation } = await loadAccountAndThread(resolved.mailActor, params, body.folder)
      if (!account || !conversation) {
        return sendApiError(reply, 404, 'NOT_FOUND', 'Mail conversation not found')
      }
      const privateToSelf = channel.visibility !== 'public'
        && channel.members.every((member) => member.userId === resolved.mailActor.userId)
      if (account.scope === 'personal' && !privateToSelf && body.includeExcerpt === true && body.confirmSharedChannel !== true) {
        return sendApiError(
          reply,
          409,
          'CONFIRM_SHARED_CHANNEL_REQUIRED',
          'Confirm sharing an excerpt from a personal mailbox into a shared channel.',
        )
      }
      const doorway = {
        source: params.source,
        accountId: params.accountId,
        mode: 'thread' as const,
        threadId: params.threadId,
        ...(body.folder ? { folder: body.folder } : {}),
      }
      const latest = conversation.messages.at(-1)
      const safeSubject = (latest?.subject ?? '').replace(/[\r\n]+/g, ' ').trim()
      const excerptBody = latest
        ? latest.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 600)
        : ''
      const excerpt = body.includeExcerpt && latest
        ? `\n\n> **${safeSubject}**\n> ${excerptBody}`
        : ''
      const content = `${body.note?.trim() || 'Shared an email thread.'}${excerpt}`
      const created = await createThreadMessage(prisma, {
        threadId: targetThreadId,
        userId: resolved.mailActor.userId,
        actorContext: resolved.context,
        authorship: PERSON_MESSAGE_AUTHORSHIP,
        content,
        mailSurfaceDoorway: doorway,
        embedding: messageEmbeddingForSender(deps.sharedModelClient, resolved.context),
      })
      if (created.kind !== 'created') {
        return sendApiError(reply, 409, 'CHANNEL_SHARE_CONFLICT', 'Could not share email to channel')
      }
      await deliverCreatedMessage({
        prisma,
        realtimeHub: deps.realtimeHub,
        buildChannelRealtimeScopes: deps.buildChannelRealtimeScopes,
        messageMemoryCaptureConfig: deps.messageMemoryCaptureConfig,
      }, {
        result: created,
        thread: { id: targetThreadId, channel },
        actorContext: resolved.context,
        log: request.log,
      })
      return reply.code(201).send(createApiResponse({
        messageId: created.message.id,
        threadId: targetThreadId,
        channelId: channel.id,
        path: buildEntityPath('message', { channelId: channel.id, threadId: targetThreadId, id: created.message.id }),
      }))
    } catch (error) {
      if (error instanceof ChannelPostForbiddenError) {
        return sendApiError(reply, 403, 'FORBIDDEN', error.message)
      }
      return fail(reply, error)
    }
  })
}
