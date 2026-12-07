import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { listEvents, respondToEvent } from '@nessie/comms-google'
import { respondToMicrosoftEvent } from '@nessie/comms-microsoft'
import { isSelectedTeam, selectedTeamIdOf } from '@nessie/db'
import { attributionFromActorContext } from '@nessie/runtime'
import {
  ConnectedMailConversationParamsSchema,
  CreateTicketFromMailInputSchema,
  MailCalendarRsvpInputSchema,
  PERSON_MESSAGE_AUTHORSHIP,
  SendMailAttachmentToFinanceInputSchema,
  ShareMailToChannelInputSchema,
  buildNessieResourcePath,
  type AuthorizedActionContext,
  type ConnectedMailConversation,
} from '@nessie/schemas'
import {
  FINANCE_RECEIPT_MAX_BYTES,
  FinanceReceiptMimeSchema,
  isFinanceReceiptXml,
} from '@nessie/schemas/finance-cash'
import {
  listConnectedMailAccounts,
  listUserCalendarAccounts,
  loadUserCalendarCredential,
  microsoftClient,
  publishTaskUpdated,
  readConnectedMailAttachment,
  readConnectedMailConversation,
  sendConnectedMailboxMail,
  taskTeamScope,
  type Actor,
  type ConnectedMailDeps,
} from '@nessie/team-admin'
import { calendarFetch } from '@nessie/team-admin/google-calendar-transport'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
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
import { readTeamWeekForPerson } from '../services/team-calendar.js'
import type { RouteDeps } from './types.js'

type ActorFn = (
  request: FastifyRequest,
  reply: FastifyReply,
) => { context: AuthorizedActionContext; mailActor: Actor } | null

const GOOGLE_RESPONSE = {
  accept: 'accepted',
  tentative: 'tentative',
  decline: 'declined',
} as const

const IMIP_PARTSTAT = {
  accept: 'ACCEPTED',
  tentative: 'TENTATIVE',
  decline: 'DECLINED',
} as const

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
  options: {
    actor: ActorFn
    requireMutation: (request: FastifyRequest, reply: FastifyReply) => boolean
    fail: (reply: FastifyReply, error: unknown) => FastifyReply
    serviceDeps: ConnectedMailDeps
    noStore: (reply: FastifyReply) => void
  },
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

  app.post('/api/mail/accounts/:source/:accountId/threads/:threadId/create-ticket', async (request, reply) => {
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
          for (let index = 0; index < latestWithAttachments.attachments.length; index += 1) {
            const file = await readConnectedMailAttachment(prisma, resolved.mailActor, {
              ...params,
              messageId: latestWithAttachments.id,
              attachmentIndex: index,
              ...(body.folder ? { folder: body.folder } : {}),
            }, serviceDeps)
            const stored = await fileService.store({
              organizationId: resolved.mailActor.organizationId,
              uploaderId: resolved.mailActor.userId,
              attribution: attributionFromActorContext(resolved.context),
              filename: file.filename,
              mime: file.contentType,
              body: Readable.from([file.content]),
              scope: { projectId: body.projectId, teamId: resolved.mailActor.teamId },
            })
            attachmentIds.push(stored.id)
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

  app.post('/api/mail/accounts/:source/:accountId/threads/:threadId/send-to-finance', async (request, reply) => {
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
      const book = await prisma.financeCashBook.findUnique({
        where: {
          organizationId_teamId: {
            organizationId: resolved.mailActor.organizationId,
            teamId: resolved.mailActor.teamId,
          },
        },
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
      )
      return reply.code(201).send(createApiResponse({
        receiptId: saved.resultId,
        key: saved.key,
        path: `/finance/cash/receipts/${encodeURIComponent(saved.resultId)}`,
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

  app.post('/api/mail/accounts/:source/:accountId/threads/:threadId/calendar-rsvp', async (request, reply) => {
    const resolved = actor(request, reply)
    if (!resolved || !requireMutation(request, reply)) return reply
    const params = parseInput(ConnectedMailConversationParamsSchema, request.params, reply, 'params')
    const body = parseInput(MailCalendarRsvpInputSchema, request.body, reply)
    if (!params || !body) return reply
    noStore(reply)
    try {
      const conversation = await readConnectedMailConversation(
        prisma,
        resolved.mailActor,
        { ...params, ...(body.folder ? { folder: body.folder } : {}) },
        serviceDeps,
      )
      const message = conversation.messages.find((item) => item.id === body.messageId)
      const invite = message?.calendarInvite
      if (!invite || (body.inviteUid && invite.uid !== body.inviteUid)) {
        return sendApiError(reply, 404, 'INVITE_NOT_FOUND', 'Calendar invitation not found on this message')
      }
      const conflicts: Array<{ title: string; start: string; end: string }> = []
      if (isSelectedTeam(resolved.mailActor.teamId)) {
        const startMs = Date.parse(invite.startsAt)
        const endMs = invite.endsAt ? Date.parse(invite.endsAt) : startMs + 30 * 60 * 1000
        const week = await readTeamWeekForPerson(
          {
            prisma,
            encryptionKeyRing: deps.encryptionKeyRing,
            uoaAssuranceResolver: deps.uoaAssuranceResolver,
            taskVisibilityFor: deps.taskVisibilityFor,
          },
          resolved.context,
          {
            from: new Date(startMs).toISOString(),
            to: new Date(endMs).toISOString(),
            people: [resolved.mailActor.userId],
          },
        )
        if (week.ok) {
          const selfRow = week.week.people.find((person) => person.userId === resolved.mailActor.userId)
          for (const event of selfRow?.events ?? []) {
            if (!event.declined) {
              conflicts.push({ title: event.title, start: event.start, end: event.end })
            }
          }
        }
      }
      let dispatchedVia: 'microsoft' | 'google' | 'imip' | null = null
      const calAccounts = isSelectedTeam(resolved.mailActor.teamId)
        ? await listUserCalendarAccounts(prisma, resolved.mailActor)
        : []
      const preferredOrder = params.source === 'microsoft' ? ['microsoft', 'google'] : ['google', 'microsoft']
      for (const provider of preferredOrder) {
        const match = calAccounts.find((candidate) => candidate.provider === provider && candidate.state === 'connected')
        if (!match) continue
        try {
          const credential = await loadUserCalendarCredential(prisma, {
            organizationId: resolved.mailActor.organizationId,
            teamId: resolved.mailActor.teamId,
            userId: resolved.mailActor.userId,
            connectionId: match.id,
            capabilityId: 'calendar.write',
            encryptionSecret: deps.encryptionKeyRing,
          })
          if (credential.provider === 'microsoft') {
            const found = await microsoftClient(serviceDeps).mailRequest<{ value?: Array<{ id?: string }> }>(
              credential.credential.accessToken,
              'calendar.findByIcalUid',
              `https://graph.microsoft.com/v1.0/me/events?$filter=${encodeURIComponent(`iCalUId eq '${invite.uid.replaceAll("'", "''")}'`)}&$select=id`,
            )
            const eventId = found.value?.[0]?.id
            if (eventId) {
              await respondToMicrosoftEvent(calendarFetch, credential.credential.accessToken, {
                eventId,
                response: GOOGLE_RESPONSE[body.response],
              })
              dispatchedVia = 'microsoft'
              break
            }
          } else {
            const events = await listEvents(calendarFetch, credential.credential.accessToken, {
              timeMin: new Date(Date.parse(invite.startsAt) - 24 * 60 * 60 * 1000).toISOString(),
              timeMax: new Date(Date.parse(invite.endsAt ?? invite.startsAt) + 24 * 60 * 60 * 1000).toISOString(),
              query: invite.summary,
            })
            const event = events.find((candidate) => candidate.iCalUid === invite.uid) ?? events[0]
            if (event) {
              await respondToEvent(calendarFetch, credential.credential.accessToken, {
                eventId: event.id,
                response: GOOGLE_RESPONSE[body.response],
                selfEmail: credential.externalUserId,
              })
              dispatchedVia = 'google'
              break
            }
          }
        } catch {
          // Fall back cleanly if the calendar provider could not match the invitation event.
        }
      }
      if (!dispatchedVia && invite.organizer && params.source === 'mailbox') {
        const [account] = await listConnectedMailAccounts(prisma, resolved.mailActor, {
          id: params.accountId,
          source: params.source,
        })
        if (account?.canSend) {
          const dtStamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
          const ics = [
            'BEGIN:VCALENDAR',
            'VERSION:2.0',
            'PRODID:-//UnlikeOtherAI//Nessie//EN',
            'METHOD:REPLY',
            'BEGIN:VEVENT',
            `UID:${invite.uid}`,
            `DTSTAMP:${dtStamp}`,
            `SUMMARY:${invite.summary}`,
            `ATTENDEE;PARTSTAT=${IMIP_PARTSTAT[body.response]}:mailto:${account.address}`,
            'END:VEVENT',
            'END:VCALENDAR',
          ].join('\r\n')
          await sendConnectedMailboxMail(
            prisma,
            resolved.mailActor,
            params.accountId,
            {
              idempotencyKey: randomUUID(),
              to: [invite.organizer],
              subject: `${body.response === 'accept' ? 'Accepted' : body.response === 'tentative' ? 'Tentative' : 'Declined'}: ${invite.summary}`.slice(0, 500),
              body: `RSVP: ${IMIP_PARTSTAT[body.response]} for ${invite.summary}`,
              inReplyTo: message?.messageId ?? undefined,
            },
            serviceDeps,
            undefined,
            [{ filename: 'invite.ics', contentType: 'text/calendar; method=REPLY; charset=utf-8', content: Buffer.from(ics, 'utf8') }],
          )
          dispatchedVia = 'imip'
        }
      }
      if (!dispatchedVia) {
        return sendApiError(
          reply,
          409,
          'CALENDAR_RSVP_UNAVAILABLE',
          'Connect your calendar or reply from a mailbox that supports RSVP.',
        )
      }
      return createApiResponse({
        status: GOOGLE_RESPONSE[body.response],
        dispatchedVia,
        conflicts,
      })
    } catch (error) {
      return fail(reply, error)
    }
  })

  app.post('/api/mail/accounts/:source/:accountId/threads/:threadId/share-channel', async (request, reply) => {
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
      const excerpt = body.includeExcerpt && latest
        ? `\n\n> **${latest.subject}**\n> ${latest.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 600)}`
        : ''
      const content = `${body.note?.trim() || 'Shared an email thread.'}${excerpt}`
      const created = await createThreadMessage(prisma, {
        threadId: targetThreadId,
        userId: resolved.mailActor.userId,
        actorContext: resolved.context,
        authorship: PERSON_MESSAGE_AUTHORSHIP,
        content,
        mailSurfaceDoorway: doorway,
        embedding: messageEmbeddingForSender(resolved.context, deps.sharedModelClient?.embeddingModel),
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
        actorContext: resolved.context,
        log: request.log,
      })
      return reply.code(201).send(createApiResponse({
        messageId: created.message.id,
        threadId: targetThreadId,
        channelId: channel.id,
        path: buildNessieResourcePath({ kind: 'message', channelId: channel.id, threadId: targetThreadId, id: created.message.id }),
      }))
    } catch (error) {
      if (error instanceof ChannelPostForbiddenError) {
        return sendApiError(reply, 403, 'FORBIDDEN', error.message)
      }
      return fail(reply, error)
    }
  })
}
