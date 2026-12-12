import {
  ConnectedMailMarkReadInputSchema,
  ConnectedMailOrganiseInputSchema,
  ConnectedMailFoldersResponseSchema,
  ConnectedMailUnifiedThreadsQuerySchema,
  CommsMailDirectoryEntrySchema,
  isAdminActor,
  ConnectedMailConversationParamsSchema,
  ConnectedMailThreadsQuerySchema,
} from '@nessie/schemas'
import {
  ConnectedMailError,
  GmailDraftError,
  listConnectedMailAccounts,
  listConnectedMailFolders,
  listConnectedMailThreads,
  listUnifiedConnectedMailThreads,
  markConnectedMailConversationRead,
  MicrosoftDraftError,
  organiseConnectedMailThreads,
  readConnectedMailAttachment,
  readConnectedMailConversation,
  readMailboxSendAction,
  undoHeldMailboxSend,
  undoHeldMicrosoftSend,
  undoHeldSend,
} from '@nessie/team-admin'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import { fileContentDisposition } from '@nessie/runtime'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { visibleCommsTeamIds } from '../services/comms/access.js'
import {
  getConnectedMailSummary,
  invalidateConnectedMailSummary,
  publishMailAccountUpdated,
  publishMailSendSettled,
} from '../services/connected-mail-summary-cache.js'
import { registerConnectedMailAttachmentRoutes } from './connected-mail-attachments.js'
import { registerConnectedMailBridgeRoutes } from './connected-mail-bridges.js'
import type { RouteDeps } from './types.js'
import { AccountParamsSchema, createConnectedMailRouteContext, requireMailMutationRequest } from './connected-mail-route-context.js'
import { registerConnectedMailComposeRoutes } from './connected-mail-compose.js'

const SendActionParamsSchema = AccountParamsSchema.extend({ actionId: z.string().uuid() }).strict()
const FlatActionParamsSchema = z.object({ actionId: z.string().uuid() }).strict()

export { requireMailMutationRequest } from './connected-mail-route-context.js'

export const registerConnectedMailRoutes = (app: FastifyInstance, deps: RouteDeps,
  fetchImpl?: typeof import('@nessie/runtime').safeFetch): void => {
  const { prisma } = deps
  const subDeps = createConnectedMailRouteContext(deps)
  const { actor, fail, serviceDeps, noStore } = subDeps
  const findActionStatus = async (
    mailActor: NonNullable<ReturnType<typeof actor>>['mailActor'],
    source: 'microsoft' | 'any',
    actionId: string,
    accountId?: string,
  ) => {
    if (source === 'any') {
      const gmail = await prisma.gmailDraftAction?.findFirst?.({
        where: {
          id: actionId,
          organizationId: mailActor.organizationId,
          ownerUserId: mailActor.userId,
          ...(accountId ? { connectionId: accountId } : {}),
        },
        select: { id: true, state: true, sendAfter: true, sentAt: true, sentMessageId: true, connectionId: true },
      })
      if (gmail) return { ...gmail, source: 'gmail' as const }
    }
    if (source === 'microsoft' || source === 'any') {
      const ms = await prisma.microsoftDraftAction?.findFirst?.({
        where: {
          id: actionId,
          organizationId: mailActor.organizationId,
          ownerUserId: mailActor.userId,
          ...(accountId ? { connectionId: accountId } : {}),
        },
        select: { id: true, state: true, sendAfter: true, sentAt: true, sentMessageId: true, connectionId: true },
      })
      if (ms) return { ...ms, source: 'microsoft' as const }
    }
    if (source === 'any') {
      const mb = await prisma.mailboxSendAction?.findFirst?.({
        where: { id: actionId, organizationId: mailActor.organizationId, ownerUserId: mailActor.userId },
        select: { id: true, state: true, sendAfter: true, connectionId: true, messageId: true },
      })
      if (mb) {
        await readMailboxSendAction(prisma, mailActor, mb.connectionId, actionId)
        return { ...mb, source: 'mailbox' as const }
      }
    }
    return null
  }

  const runUndo = async (
    mailActor: NonNullable<ReturnType<typeof actor>>['mailActor'],
    source: 'gmail' | 'microsoft' | 'mailbox',
    accountId: string,
    actionId: string,
    reply: FastifyReply,
  ) => {
    try {
      if (source === 'gmail') {
        const result = await undoHeldSend(prisma, {
          organizationId: mailActor.organizationId,
          userId: mailActor.userId,
          draftActionId: actionId,
        })
        await publishMailSendSettled(deps, mailActor, { actionId, accountId, source, status: 'cancelled' })
        return createApiResponse({ state: result.state, actionId })
      }
      if (source === 'microsoft') {
        const result = await undoHeldMicrosoftSend(prisma, {
          organizationId: mailActor.organizationId,
          userId: mailActor.userId,
          draftActionId: actionId,
        })
        await publishMailSendSettled(deps, mailActor, { actionId, accountId, source, status: 'cancelled' })
        return createApiResponse({ state: result.state, actionId })
      }
      const result = await undoHeldMailboxSend(prisma, {
        organizationId: mailActor.organizationId,
        userId: mailActor.userId,
        connectionId: accountId,
        actionId,
      })
      await publishMailSendSettled(deps, mailActor, { actionId, accountId, source, status: 'cancelled' })
      return createApiResponse({ state: result.state, actionId: result.id })
    } catch (error) {
      if ((error instanceof ConnectedMailError && error.code === 'STALE_CURSOR')
        || ((error instanceof GmailDraftError || error instanceof MicrosoftDraftError)
          && error.code === 'DRAFT_NOT_SENDABLE')) {
        return sendApiError(reply, 409, 'ALREADY_SENT', 'Mail has already been sent and can no longer be undone.')
      }
      return fail(reply, error)
    }
  }

  app.get('/api/v1/comms/mail/accounts', async (request, reply) => {
    const resolved = actor(request, reply)
    if (!resolved) return reply
    noStore(reply)
    return createApiResponse(await listConnectedMailAccounts(prisma, resolved.mailActor))
  })

  app.get('/api/v1/comms/mail/accounts/summary', async (request, reply) => {
    const resolved = actor(request, reply)
    if (!resolved) return reply
    noStore(reply)
    return createApiResponse(await getConnectedMailSummary(deps, resolved.mailActor, serviceDeps))
  })

  app.get('/api/v1/comms/mail/inbox/threads', async (request, reply) => {
    const resolved = actor(request, reply)
    if (!resolved) return reply
    const query = parseInput(ConnectedMailUnifiedThreadsQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    noStore(reply)
    try {
      return createApiResponse(await listUnifiedConnectedMailThreads(prisma, resolved.mailActor, query, serviceDeps))
    } catch (error) {
      return fail(reply, error)
    }
  })

  app.get('/api/v1/comms/mail/accounts/:source/:accountId', async (request, reply) => {
    const resolved = actor(request, reply)
    if (!resolved) return reply
    const params = parseInput(AccountParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const rows = await listConnectedMailAccounts(prisma, resolved.mailActor,
      { id: params.accountId, source: params.source })
    const availableMailbox = params.source === 'mailbox' && isAdminActor(resolved.context)
      ? await prisma.mailboxConnection.findFirst({ where: {
        id: params.accountId, organizationId: resolved.mailActor.organizationId,
        clientsOnly: false,
        teamId: { in: await visibleCommsTeamIds(prisma, resolved.context) }, commsEndpoint: null,
      }, select: { id: true, label: true, address: true, teamId: true } }) : null
    if (!rows[0] && !availableMailbox) return sendApiError(reply, 404, 'NOT_FOUND', 'Mail account is unavailable')
    noStore(reply)
    return createApiResponse(CommsMailDirectoryEntrySchema.parse({ account: rows[0] ?? null, availableMailbox }))
  })

  app.get('/api/v1/comms/mail/accounts/:source/:accountId/folders', async (request, reply) => {
    const resolved = actor(request, reply)
    if (!resolved) return reply
    const params = parseInput(AccountParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    noStore(reply)
    try {
      const folders = await listConnectedMailFolders(prisma, resolved.mailActor, params, serviceDeps)
      return createApiResponse(ConnectedMailFoldersResponseSchema.parse({ folders }))
    } catch (error) {
      return fail(reply, error)
    }
  })

  app.get('/api/v1/comms/mail/accounts/:source/:accountId/threads', async (request, reply) => {
    const resolved = actor(request, reply)
    if (!resolved) return reply
    const params = parseInput(AccountParamsSchema, request.params, reply, 'params')
    const query = parseInput(ConnectedMailThreadsQuerySchema, request.query, reply, 'query')
    if (!params || !query) return reply
    noStore(reply)
    try {
      return createApiResponse(await listConnectedMailThreads(prisma, resolved.mailActor, {
        ...params,
        ...query,
        folder: query.folder ?? 'INBOX',
        pageSize: query.pageSize ?? 25,
        unreadOnly: query.unreadOnly === true ? true : query.unreadOnly === false ? false : undefined,
      }, serviceDeps))
    } catch (error) {
      return fail(reply, error)
    }
  })

  app.post('/api/v1/comms/mail/accounts/:source/:accountId/threads/organise', async (request, reply) => {
    const resolved = actor(request, reply)
    if (!resolved || !requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(AccountParamsSchema, request.params, reply, 'params')
    const body = parseInput(ConnectedMailOrganiseInputSchema, request.body, reply)
    if (!params || !body) return reply
    noStore(reply)
    try {
      const result = await organiseConnectedMailThreads(prisma, resolved.mailActor, { ...params, ...body }, serviceDeps)
      invalidateConnectedMailSummary(resolved.mailActor)
      await publishMailAccountUpdated(deps, resolved.mailActor, { accountId: params.accountId, source: params.source })
      return createApiResponse(result)
    } catch (error) {
      return fail(reply, error)
    }
  })

  app.get('/api/v1/comms/mail/accounts/:source/:accountId/threads/:threadId', async (request, reply) => {
    const resolved = actor(request, reply)
    if (!resolved) return reply
    const params = parseInput(ConnectedMailConversationParamsSchema, request.params, reply, 'params')
    const query = parseInput(z.object({ folder: z.string().min(1).max(500).optional() }).strict(), request.query, reply, 'query')
    if (!params || !query) return reply
    noStore(reply)
    try {
      const conversation = await readConnectedMailConversation(
        prisma, resolved.mailActor, { ...params, ...query }, { ...serviceDeps, fetchImpl },
      )
      return createApiResponse(conversation)
    } catch (error) {
      return fail(reply, error)
    }
  })

  app.post('/api/v1/comms/mail/accounts/:source/:accountId/threads/:threadId/read', async (request, reply) => {
    const resolved = actor(request, reply)
    if (!resolved || !requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(ConnectedMailConversationParamsSchema, request.params, reply, 'params')
    const body = parseInput(ConnectedMailMarkReadInputSchema, request.body, reply)
    if (!params || !body) return reply
    noStore(reply)
    try {
      await markConnectedMailConversationRead(prisma, resolved.mailActor, { ...params, ...body }, serviceDeps)
      invalidateConnectedMailSummary(resolved.mailActor)
      await publishMailAccountUpdated(deps, resolved.mailActor, { accountId: params.accountId, source: params.source })
      return createApiResponse({ markedRead: true })
    } catch (error) { return fail(reply, error) }
  })

  app.get('/api/v1/comms/mail/accounts/:source/:accountId/threads/:threadId/messages/:messageId/attachments/:attachmentIndex',
    async (request, reply) => {
      const resolved = actor(request, reply)
      if (!resolved) return reply
      noStore(reply)
      const params = parseInput(ConnectedMailConversationParamsSchema.extend({
        messageId: z.string().min(1).max(500), attachmentIndex: z.coerce.number().int().min(0).max(99),
      }), request.params, reply, 'params')
      const query = parseInput(z.object({ folder: z.string().min(1).max(500).optional() }).strict(), request.query, reply, 'query')
      if (!params || !query) return reply
      try {
        const file = await readConnectedMailAttachment(prisma, resolved.mailActor, { ...params, ...query }, serviceDeps)
        reply.header('Content-Type', file.contentType)
        reply.header('Content-Length', file.content.byteLength)
        reply.header('Content-Disposition', fileContentDisposition('attachment', file.filename))
        reply.header('X-Content-Type-Options', 'nosniff')
        reply.header('Content-Security-Policy', "default-src 'none'; sandbox")
        reply.header('Referrer-Policy', 'no-referrer')
        return reply.send(file.content)
      } catch (error) { return fail(reply, error) }
    })

  app.get('/api/v1/comms/mail/send-actions/:actionId', async (request, reply) => {
    const resolved = actor(request, reply)
    if (!resolved) return reply
    const params = parseInput(FlatActionParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    noStore(reply)
    try {
      const found = await findActionStatus(resolved.mailActor, 'any', params.actionId)
      if (!found) return sendApiError(reply, 404, 'NOT_FOUND', 'Send action not found')
      return createApiResponse(found)
    } catch (error) { return fail(reply, error) }
  })

  app.get('/api/v1/comms/mail/accounts/:source/:accountId/send-actions/:actionId', async (request, reply) => {
    const resolved = actor(request, reply)
    if (!resolved) return reply
    const params = parseInput(SendActionParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    if (params.source === 'gmail') {
      sendApiError(reply, 409, 'CAPABILITY_UNSUPPORTED', 'Only SMTP mailboxes have send actions')
      return reply
    }
    try {
      const action = params.source === 'microsoft'
        ? await findActionStatus(resolved.mailActor, 'microsoft', params.actionId, params.accountId)
        : await readMailboxSendAction(prisma, resolved.mailActor, params.accountId, params.actionId)
      if (!action) return sendApiError(reply, 404, 'NOT_FOUND', 'Send action not found')
      noStore(reply)
      return createApiResponse(action)
    } catch (error) {
      return fail(reply, error)
    }
  })

  app.post('/api/v1/comms/mail/accounts/:source/:accountId/send-actions/:actionId/undo', async (request, reply) => {
    const resolved = actor(request, reply)
    if (!resolved || !requireMailMutationRequest(request, reply, deps, { emptyBody: true })) return reply
    const params = parseInput(SendActionParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    noStore(reply)
    return runUndo(resolved.mailActor, params.source, params.accountId, params.actionId, reply)
  })

  app.post('/api/v1/comms/mail/send-actions/:actionId/undo', async (request, reply) => {
    const resolved = actor(request, reply)
    if (!resolved || !requireMailMutationRequest(request, reply, deps, { emptyBody: true })) return reply
    const params = parseInput(FlatActionParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    noStore(reply)
    try {
      const found = await findActionStatus(resolved.mailActor, 'any', params.actionId)
      if (!found) return sendApiError(reply, 404, 'NOT_FOUND', 'Send action not found')
      return runUndo(resolved.mailActor, found.source, found.connectionId, params.actionId, reply)
    } catch (error) { return fail(reply, error) }
  })

  registerConnectedMailComposeRoutes(app, deps, subDeps)
  registerConnectedMailAttachmentRoutes(app, deps, subDeps)
  registerConnectedMailBridgeRoutes(app, deps, subDeps)
}
