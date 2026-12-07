import { emailPictureAuthorityForPerson } from '@nessie/dashboard'
import { EmailMediaError } from '@nessie/team-admin/email-media'
import { createApiEmailDocumentLinks, emailMediaPersonForRequest, prepareActorEmailMedia,
  sendEmailMediaError } from '../services/email-media.js'
import { selectedTeamIdOf } from '@nessie/db'
import {
  ConnectedMailMarkReadInputSchema,
  ConnectedMailOrganiseInputSchema,
  ConnectedMailFoldersResponseSchema,
  ConnectedMailMicrosoftDraftSendInputSchema,
  ConnectedMailUnifiedThreadsQuerySchema,
  CommsMailDirectoryEntrySchema,
  isAdminActor,
  ConnectedMailAccountIdSchema,
  ConnectedMailComposeInputSchema,
  ConnectedMailDraftCreateInputSchema,
  ConnectedMailConversationParamsSchema,
  ConnectedMailGmailDraftSendInputSchema,
  ConnectedMailboxSendInputSchema,
  ConnectedMailSourceSchema,
  ConnectedMailThreadsQuerySchema,
} from '@nessie/schemas'
import {
  composeDraftForUser,
  composeMicrosoftDraftForUser,
  ConnectedMailError,
  discardMicrosoftDraftForUser,
  getMicrosoftDraftForUser,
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
  readDraftForUser,
  readMailboxSendAction,
  sendConnectedMailboxMail,
  sendDraftForUser,
  sendMicrosoftDraftForUser,
  undoHeldMailboxSend,
  undoHeldMicrosoftSend,
  undoHeldSend,
  updateDraftForUser,
  updateMicrosoftDraftForUser,
} from '@nessie/team-admin'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { EmailAttachmentError, fileContentDisposition } from '@nessie/runtime'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { isOriginAllowed } from '../lib/server-origin-policy.js'
import { visibleCommsTeamIds } from '../services/comms/access.js'
import { emitAuditEvent } from '../services/audit.js'
import {
  getConnectedMailSummary,
  invalidateConnectedMailSummary,
  publishMailAccountUpdated,
  publishMailSendSettled,
} from '../services/connected-mail-summary-cache.js'
import { loadMailSendFiles } from '../services/mail-send-files.js'
import { registerConnectedMailAttachmentRoutes } from './connected-mail-attachments.js'
import { registerConnectedMailBridgeRoutes } from './connected-mail-bridges.js'
import type { RouteDeps } from './types.js'

const AccountParamsSchema = z.object({
  accountId: ConnectedMailAccountIdSchema,
  source: ConnectedMailSourceSchema,
}).strict()

const DraftParamsSchema = AccountParamsSchema.extend({ draftId: z.string().uuid() }).strict()
const SendActionParamsSchema = AccountParamsSchema.extend({ actionId: z.string().uuid() }).strict()
const FlatActionParamsSchema = z.object({ actionId: z.string().uuid() }).strict()
const UNDO_WINDOW_MS = Number(process.env.NESSIE_GMAIL_UNDO_WINDOW_MS ?? 15_000)

const noStore = (reply: { header: (name: string, value: string) => unknown }): void => {
  reply.header('Cache-Control', 'private, no-store')
}

const connectedMailStatus = (error: ConnectedMailError): number => {
  if (error.code === 'NOT_FOUND') return 404
  if (error.code === 'CAPABILITY_UNSUPPORTED' || error.code === 'STALE_CURSOR' || error.code === 'DELIVERY_UNKNOWN') {
    return 409
  }
  if (error.code === 'INVALID_RECIPIENT' || error.code === 'UNSUPPORTED_FILTER') return 400
  if (error.code === 'DELIVERY_REJECTED') return 422
  if (error.code === 'RESPONSE_TOO_LARGE') return 413
  if (error.code === 'ABORTED') return 408
  // Not 401: the shared client treats every 401 as an expired session, rotates
  // the single-use refresh cookie and replays the request once — which would
  // re-issue a send. 401 stays reserved for session authentication.
  if (error.code === 'NEEDS_REAUTHORIZATION') return 409
  return 502
}

const draftErrorStatus = (code: string): number => {
  if (code === 'DRAFT_NOT_FOUND' || code === 'MICROSOFT_NOT_CONNECTED' || code === 'GMAIL_NOT_CONNECTED') return 404
  if (code === 'DRAFT_CHANGED' || code === 'DRAFT_NOT_SENDABLE' || code === 'DELIVERY_UNKNOWN'
    || code === 'NEEDS_REAUTHORIZATION' || code === 'SCOPE_MISSING' || code === 'CAPABILITY_BLOCKED'
    || code === 'AMBIGUOUS_ACCOUNT') return 409
  if (code === 'PROVIDER_FAILED') return 502
  return 400
}

/** Cookie-authenticated provider writes reject cross-site and simple-form requests. */
export const requireMailMutationRequest = (
  request: FastifyRequest,
  reply: Parameters<typeof sendApiError>[0],
  deps: RouteDeps,
  /**
   * `emptyBody`: the action carries no input (starting a sign-in or undo), so no body,
   * or an empty JSON object, is accepted. The origin check is unchanged.
   */
  options: { emptyBody?: boolean } = {},
): boolean => {
  const origin = deps.parseHeaderValue(request.headers.origin)
  if (!origin || !isOriginAllowed({
    allowedOrigins: deps.allowedCorsOrigins,
    mode: deps.config.mode,
    teamHostBaseDomain: deps.teamHostBaseDomain,
    origin,
  })) {
    sendApiError(reply, 403, 'ORIGIN_FORBIDDEN', 'A permitted browser origin is required')
    return false
  }
  const body = request.body
  if (options.emptyBody && (body === undefined || body === null)) return true
  if (options.emptyBody && deps.isJsonContentType(request) && typeof body === 'object'
    && body !== null && !Array.isArray(body) && Object.keys(body).length === 0) {
    return true
  }
  if (!deps.isJsonContentType(request)) {
    sendApiError(reply, 415, 'UNSUPPORTED_MEDIA_TYPE', 'Expected application/json')
    return false
  }
  if (!request.body || typeof request.body !== 'object' || Array.isArray(request.body)
    || Object.keys(request.body).length === 0) {
    sendApiError(reply, 400, 'VALIDATION_ERROR', 'A non-empty JSON body is required', 'body')
    return false
  }
  return true
}

export const registerConnectedMailRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireUserActor } = deps
  const serviceDeps = {
    encryptionSecret: deps.encryptionKeyRing,
    files: deps.fileService,
    threadTokenSecret: deps.authSecret,
  }
  const actor = (request: FastifyRequest, reply: Parameters<typeof sendApiError>[0]) => {
    const context = requireActorContext(request, reply)
    if (!context || !requireUserActor(context, reply)) return null
    if (context.actionContext.agentCredentialId) {
      sendApiError(reply, 403, 'USER_REQUIRED', 'Open Mail in your own Nessie session.')
      return null
    }
    return {
      context,
      mailActor: {
        organizationId: context.tenant.organizationId,
        teamId: selectedTeamIdOf(context.tenant),
        userId: context.actor.actorId,
        uoaTeamRoles: context.actionContext.uoaTeamRoles,
      },
    }
  }
  const fail = (reply: Parameters<typeof sendApiError>[0], error: unknown) => {
    if (error instanceof EmailMediaError) return sendEmailMediaError(reply, error)
    if (error instanceof EmailAttachmentError) {
      sendApiError(reply, 400, error.code, 'Email attachments are unavailable or too large')
      return reply
    }
    if (error instanceof ConnectedMailError) {
      sendApiError(
        reply, connectedMailStatus(error), error.code, 'Mail account is unavailable', undefined,
        error.actionId ? { actionId: error.actionId } : undefined,
      )
      return reply
    }
    if (error instanceof GmailDraftError) {
      sendApiError(reply, draftErrorStatus(error.code), error.code, 'Gmail draft is unavailable')
      return reply
    }
    if (error instanceof MicrosoftDraftError) {
      sendApiError(reply, draftErrorStatus(error.code), error.code, 'Outlook draft is unavailable')
      return reply
    }
    throw error
  }

  const formatFiles = async (
    resolved: NonNullable<ReturnType<typeof actor>>,
    body: {
      attachmentIds?: readonly string[]
      documentIds?: readonly string[]
      forwardedAttachments?: z.infer<typeof ConnectedMailComposeInputSchema>['forwardedAttachments']
    },
  ) => loadMailSendFiles(deps, resolved.context, {
    attachmentIds: body.attachmentIds,
    documentIds: body.documentIds,
    forwardedAttachments: body.forwardedAttachments,
    mailActor: resolved.mailActor,
    serviceDeps,
  })

  const findActionStatus = async (
    mailActor: NonNullable<ReturnType<typeof actor>>['mailActor'],
    source: 'gmail' | 'microsoft' | 'mailbox' | 'any',
    actionId: string,
    accountId?: string,
  ) => {
    if (source === 'mailbox') {
      if (!accountId) return null
      return readMailboxSendAction(prisma, mailActor, accountId, actionId)
    }
    if (source === 'gmail' || source === 'any') {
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
      if (mb) return { ...mb, source: 'mailbox' as const }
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

  app.get('/api/mail/accounts', async (request, reply) => {
    const resolved = actor(request, reply)
    if (!resolved) return reply
    noStore(reply)
    return createApiResponse(await listConnectedMailAccounts(prisma, resolved.mailActor))
  })

  app.get('/api/mail/accounts/summary', async (request, reply) => {
    const resolved = actor(request, reply)
    if (!resolved) return reply
    noStore(reply)
    return createApiResponse(await getConnectedMailSummary(deps, resolved.mailActor, serviceDeps))
  })

  app.get('/api/mail/inbox/threads', async (request, reply) => {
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

  app.get('/api/mail/accounts/:source/:accountId', async (request, reply) => {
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

  app.get('/api/mail/accounts/:source/:accountId/folders', async (request, reply) => {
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

  app.get('/api/mail/accounts/:source/:accountId/threads', async (request, reply) => {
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
        pageSize: query.pageSize ?? 25,
        unreadOnly: query.unreadOnly === true ? true : query.unreadOnly === false ? false : undefined,
      }, serviceDeps))
    } catch (error) {
      return fail(reply, error)
    }
  })

  app.post('/api/mail/accounts/:source/:accountId/threads/organise', async (request, reply) => {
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

  app.get('/api/mail/accounts/:source/:accountId/threads/:threadId', async (request, reply) => {
    const resolved = actor(request, reply)
    if (!resolved) return reply
    const params = parseInput(ConnectedMailConversationParamsSchema, request.params, reply, 'params')
    const query = parseInput(z.object({ folder: z.string().min(1).max(500).optional() }).strict(), request.query, reply, 'query')
    if (!params || !query) return reply
    noStore(reply)
    try {
      const conversation = await readConnectedMailConversation(
        prisma, resolved.mailActor, { ...params, ...query }, serviceDeps,
      )
      return createApiResponse(conversation)
    } catch (error) {
      return fail(reply, error)
    }
  })

  app.post('/api/mail/accounts/:source/:accountId/threads/:threadId/read', async (request, reply) => {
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

  app.get('/api/mail/accounts/:source/:accountId/threads/:threadId/messages/:messageId/attachments/:attachmentIndex',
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

  app.get('/api/mail/send-actions/:actionId', async (request, reply) => {
    const resolved = actor(request, reply)
    if (!resolved) return reply
    const params = parseInput(FlatActionParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    noStore(reply)
    const found = await findActionStatus(resolved.mailActor, 'any', params.actionId)
    if (!found) return sendApiError(reply, 404, 'NOT_FOUND', 'Send action not found')
    return createApiResponse(found)
  })

  app.get('/api/mail/accounts/:source/:accountId/send-actions/:actionId', async (request, reply) => {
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

  app.post('/api/mail/accounts/:source/:accountId/send-actions/:actionId/undo', async (request, reply) => {
    const resolved = actor(request, reply)
    if (!resolved || !requireMailMutationRequest(request, reply, deps, { emptyBody: true })) return reply
    const params = parseInput(SendActionParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    noStore(reply)
    return runUndo(resolved.mailActor, params.source, params.accountId, params.actionId, reply)
  })

  app.post('/api/mail/send-actions/:actionId/undo', async (request, reply) => {
    const resolved = actor(request, reply)
    if (!resolved || !requireMailMutationRequest(request, reply, deps, { emptyBody: true })) return reply
    const params = parseInput(FlatActionParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    noStore(reply)
    const found = await findActionStatus(resolved.mailActor, 'any', params.actionId)
    if (!found) return sendApiError(reply, 404, 'NOT_FOUND', 'Send action not found')
    return runUndo(resolved.mailActor, found.source, found.connectionId, params.actionId, reply)
  })

  app.post('/api/mail/accounts/:source/:accountId/drafts', async (request, reply) => {
    const resolved = actor(request, reply)
    if (!resolved || !requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(AccountParamsSchema, request.params, reply, 'params')
    const body = parseInput(ConnectedMailDraftCreateInputSchema, request.body, reply)
    if (!params || !body) return reply
    if (params.source === 'mailbox') {
      sendApiError(reply, 409, 'CAPABILITY_UNSUPPORTED', 'SMTP mailboxes do not store provider drafts')
      return reply
    }
    try {
      const files = await formatFiles(resolved, body)
      const attachments = files.map((file) => ({ filename: file.filename, mimeType: file.mime, content: file.bytes }))
      const action = params.source === 'microsoft'
        ? await composeMicrosoftDraftForUser(prisma, {
            connectionId: params.accountId,
            includeSignature: body.includeSignature,
            message: {
              attachments,
              bcc: body.bcc,
              body: body.body,
              cc: body.cc,
              format: body.format,
              inReplyTo: body.inReplyTo,
              subject: body.subject,
              to: body.to,
            },
            organizationId: resolved.mailActor.organizationId,
            teamId: resolved.mailActor.teamId,
            idempotencyKey: body.idempotencyKey,
            providerThreadId: body.providerThreadId,
            userId: resolved.mailActor.userId,
          }, serviceDeps)
        : await composeDraftForUser(prisma, {
            connectionId: params.accountId,
            signatureAuthor: { kind: 'person', include: body.includeSignature },
            message: {
              attachments,
              bcc: body.bcc,
              body: body.body,
              cc: body.cc,
              format: body.format,
              inReplyTo: body.inReplyTo,
              ...(body.inReplyTo ? { references: [body.inReplyTo] } : {}),
              subject: body.subject,
              to: body.to,
            },
            organizationId: resolved.mailActor.organizationId,
            teamId: resolved.mailActor.teamId,
            idempotencyKey: body.idempotencyKey,
            providerThreadId: body.providerThreadId,
            userId: resolved.mailActor.userId,
          }, serviceDeps)
      noStore(reply)
      return createApiResponse({
        id: action.id, revision: action.revision, contentFingerprint: action.contentFingerprint,
      })
    } catch (error) {
      return fail(reply, error)
    }
  })

  app.patch('/api/mail/accounts/:source/:accountId/drafts/:draftId', async (request, reply) => {
    const resolved = actor(request, reply)
    if (!resolved || !requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(DraftParamsSchema, request.params, reply, 'params')
    const body = parseInput(ConnectedMailComposeInputSchema, request.body, reply)
    if (!params || !body) return reply
    if (params.source === 'mailbox') {
      sendApiError(reply, 409, 'CAPABILITY_UNSUPPORTED', 'SMTP mailboxes do not store provider drafts')
      return reply
    }
    try {
      const files = await formatFiles(resolved, body)
      const attachments = files.map((file) => ({ filename: file.filename, mimeType: file.mime, content: file.bytes }))
      const action = params.source === 'microsoft'
        ? await updateMicrosoftDraftForUser(prisma, {
            connectionId: params.accountId,
            draftActionId: params.draftId,
            message: {
              attachments,
              bcc: body.bcc,
              body: body.body,
              cc: body.cc,
              format: body.format,
              inReplyTo: body.inReplyTo,
              subject: body.subject,
              to: body.to,
            },
            organizationId: resolved.mailActor.organizationId,
            teamId: resolved.mailActor.teamId,
            userId: resolved.mailActor.userId,
          }, serviceDeps)
        : await updateDraftForUser(prisma, {
            connectionId: params.accountId,
            draftActionId: params.draftId,
            retainedAttachmentFingerprints: body.retainedAttachmentFingerprints,
            message: {
              attachments,
              bcc: body.bcc,
              body: body.body,
              cc: body.cc,
              format: body.format,
              inReplyTo: body.inReplyTo,
              ...(body.inReplyTo ? { references: [body.inReplyTo] } : {}),
              subject: body.subject,
              to: body.to,
            },
            organizationId: resolved.mailActor.organizationId,
            teamId: resolved.mailActor.teamId,
            userId: resolved.mailActor.userId,
          }, serviceDeps)
      noStore(reply)
      return createApiResponse({
        id: action.id, revision: action.revision, contentFingerprint: action.contentFingerprint,
      })
    } catch (error) {
      return fail(reply, error)
    }
  })

  app.get('/api/mail/accounts/:source/:accountId/drafts/:draftId', async (request, reply) => {
    const resolved = actor(request, reply)
    if (!resolved) return reply
    const params = parseInput(DraftParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    if (params.source === 'mailbox') {
      return sendApiError(reply, 409, 'CAPABILITY_UNSUPPORTED', 'SMTP mailboxes do not store provider drafts')
    }
    noStore(reply)
    try {
      const draft = params.source === 'microsoft'
        ? await getMicrosoftDraftForUser(prisma, {
            organizationId: resolved.mailActor.organizationId,
            teamId: resolved.mailActor.teamId,
            userId: resolved.mailActor.userId,
            draftActionId: params.draftId,
          }, serviceDeps)
        : await readDraftForUser(prisma, {
            organizationId: resolved.mailActor.organizationId,
            userId: resolved.mailActor.userId,
            draftActionId: params.draftId,
          }, serviceDeps)
      return createApiResponse(draft)
    } catch (error) {
      return fail(reply, error)
    }
  })

  app.delete('/api/mail/accounts/:source/:accountId/drafts/:draftId', async (request, reply) => {
    const resolved = actor(request, reply)
    if (!resolved || !requireMailMutationRequest(request, reply, deps, { emptyBody: true })) return reply
    const params = parseInput(DraftParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    if (params.source !== 'microsoft') {
      return sendApiError(reply, 409, 'CAPABILITY_UNSUPPORTED', 'Provider draft deletion is available for Microsoft 365')
    }
    noStore(reply)
    try {
      return createApiResponse(await discardMicrosoftDraftForUser(prisma, {
        organizationId: resolved.mailActor.organizationId,
        userId: resolved.mailActor.userId,
        draftActionId: params.draftId,
      }, serviceDeps))
    } catch (error) {
      return fail(reply, error)
    }
  })

  app.post('/api/mail/accounts/:source/:accountId/send', async (request, reply) => {
    const resolved = actor(request, reply)
    if (!resolved || !requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(AccountParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      if (params.source === 'gmail') {
        const body = parseInput(ConnectedMailGmailDraftSendInputSchema, request.body, reply)
        if (!body) return reply
        const result = await sendDraftForUser(prisma, {
          connectionId: params.accountId,
          draftActionId: body.draftId,
          expectedFingerprint: body.expectedFingerprint,
          holdMs: body.holdMs ?? UNDO_WINDOW_MS,
          organizationId: resolved.mailActor.organizationId,
          teamId: resolved.mailActor.teamId,
          userId: resolved.mailActor.userId,
        }, serviceDeps)
        await emitAuditEvent(prisma, {
          action: result.status === 'held' ? 'gmail.draft.held' : 'gmail.draft.sent',
          actorContext: resolved.context, outcome: 'success',
          metadata: { source: params.source, status: result.status }, resourceId: result.action.id,
          resourceType: 'gmail_draft_action',
        })
        noStore(reply)
        return createApiResponse(result.status === 'held'
          ? { status: 'sending', actionId: result.action.id, sendAfter: result.sendAfter.toISOString() }
          : { status: 'sent', actionId: result.action.id, sentMessageId: result.sentMessageId })
      }
      if (params.source === 'microsoft') {
        let result
        if (request.body && typeof request.body === 'object' && 'draftId' in request.body) {
          const body = parseInput(ConnectedMailMicrosoftDraftSendInputSchema, request.body, reply)
          if (!body) return reply
          result = await sendMicrosoftDraftForUser(prisma, {
            connectionId: params.accountId,
            draftActionId: body.draftId,
            expectedFingerprint: body.expectedFingerprint,
            holdMs: body.holdMs ?? UNDO_WINDOW_MS,
            organizationId: resolved.mailActor.organizationId,
            teamId: resolved.mailActor.teamId,
            userId: resolved.mailActor.userId,
          }, serviceDeps)
        } else {
          const body = parseInput(ConnectedMailboxSendInputSchema, request.body, reply)
          if (!body) return reply
          const files = await formatFiles(resolved, body)
          const draft = await composeMicrosoftDraftForUser(prisma, {
            connectionId: params.accountId,
            includeSignature: body.includeSignature,
            idempotencyKey: body.idempotencyKey,
            providerThreadId: body.providerThreadId,
            organizationId: resolved.mailActor.organizationId,
            teamId: resolved.mailActor.teamId,
            userId: resolved.mailActor.userId,
            message: {
              attachments: files.map((file) => ({ filename: file.filename, mimeType: file.mime, content: file.bytes })),
              bcc: body.bcc,
              body: body.body,
              cc: body.cc,
              format: body.format,
              inReplyTo: body.inReplyTo,
              subject: body.subject,
              to: body.to,
            },
          }, serviceDeps)
          result = await sendMicrosoftDraftForUser(prisma, {
            connectionId: params.accountId,
            draftActionId: draft.id,
            expectedFingerprint: draft.contentFingerprint,
            holdMs: body.holdMs ?? UNDO_WINDOW_MS,
            organizationId: resolved.mailActor.organizationId,
            teamId: resolved.mailActor.teamId,
            userId: resolved.mailActor.userId,
          }, serviceDeps)
        }
        if (result.status === 'sent') {
          await emitAuditEvent(prisma, {
            action: 'email.sent', actorContext: resolved.context, outcome: 'success',
            metadata: { source: params.source, status: 'sent' }, resourceId: result.action.id,
            resourceType: 'microsoft_draft_action',
          })
          await publishMailSendSettled(deps, resolved.mailActor, {
            actionId: result.action.id, accountId: params.accountId, source: params.source, status: 'sent',
          })
        }
        noStore(reply)
        return createApiResponse(result.status === 'held'
          ? { status: 'held', actionId: result.action.id, sendAfter: result.sendAfter.toISOString() }
          : { status: 'sent', actionId: result.action.id, sentMessageId: result.sentMessageId })
      }
      const body = parseInput(ConnectedMailboxSendInputSchema, request.body, reply)
      if (!body) return reply
      const files = await formatFiles(resolved, body)
      const result = await sendConnectedMailboxMail(
        prisma, resolved.mailActor, params.accountId, { ...body, holdMs: body.holdMs ?? UNDO_WINDOW_MS },
        { ...serviceDeps, emailDocumentLinks: createApiEmailDocumentLinks(),
          emailMediaAuthority: emailPictureAuthorityForPerson(prisma, resolved.context, resolved.mailActor.teamId) },
        undefined, files.map((file) => ({ filename: file.filename, contentType: file.mime, content: file.bytes })),
        () => prepareActorEmailMedia({ ...deps, publicAssetUrl: deps.config?.storage?.publicAssetUrl },
          resolved.context, body.body, emailMediaPersonForRequest(resolved.context)),
      )
      if (result.status === 'sent') {
        await emitAuditEvent(prisma, {
          action: 'email.sent', actorContext: resolved.context, outcome: 'success',
          metadata: { source: params.source, status: 'sent' }, resourceId: params.accountId,
          resourceType: 'connected_mail_account',
        })
        await publishMailSendSettled(deps, resolved.mailActor, {
          actionId: result.actionId, accountId: params.accountId, source: params.source, status: 'sent',
        })
      }
      noStore(reply)
      return createApiResponse(result)
    } catch (error) {
      if (params.source === 'mailbox' && error instanceof ConnectedMailError
        && error.code === 'DELIVERY_UNKNOWN' && error.deliveryUnknownTransitioned) {
        await emitAuditEvent(prisma, {
          action: 'email.send_failed', actorContext: resolved.context, outcome: 'error',
          metadata: { source: params.source, status: 'delivery_unknown' },
          resourceId: error.actionId ?? params.accountId,
          resourceType: error.actionId ? 'mailbox_send_action' : 'connected_mail_account',
        })
      }
      return fail(reply, error)
    }
  })

  const subDeps = {
    actor,
    requireMutation: (request: FastifyRequest, reply: FastifyReply) => requireMailMutationRequest(request, reply, deps),
    fail,
    serviceDeps,
    noStore,
  }
  registerConnectedMailAttachmentRoutes(app, deps, subDeps)
  registerConnectedMailBridgeRoutes(app, deps, subDeps)
}
