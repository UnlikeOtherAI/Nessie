import { emailPictureAuthorityForPerson } from '@nessie/dashboard'
import {
  createApiEmailDocumentLinks,
  emailMediaPersonForRequest,
  prepareActorEmailMedia,
} from '../services/email-media.js'
import {
  ConnectedMailMicrosoftDraftSendInputSchema,
  ConnectedMailComposeInputSchema,
  ConnectedMailDraftCreateInputSchema,
  ConnectedMailGmailDraftSendInputSchema,
  ConnectedMailboxSendInputSchema,
} from '@nessie/schemas'
import {
  composeDraftForUser,
  composeMicrosoftDraftForUser,
  ConnectedMailError,
  discardMicrosoftDraftForUser,
  getMicrosoftDraftForUser,
  readDraftForUser,
  sendConnectedMailboxMail,
  sendDraftForUser,
  sendMicrosoftDraftForUser,
  updateDraftForUser,
  updateMicrosoftDraftForUser,
} from '@nessie/team-admin'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import { publishMailSendSettled } from '../services/connected-mail-summary-cache.js'
import { loadMailSendFiles } from '../services/mail-send-files.js'
import type { RouteDeps } from './types.js'
import {
  AccountParamsSchema, type createConnectedMailRouteContext, requireMailMutationRequest,
} from './connected-mail-route-context.js'

const DraftParamsSchema = AccountParamsSchema.extend({ draftId: z.string().uuid() }).strict()
const UNDO_WINDOW_MS = Number(process.env.NESSIE_GMAIL_UNDO_WINDOW_MS ?? 15_000)

export const registerConnectedMailComposeRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  options: ReturnType<typeof createConnectedMailRouteContext>,
): void => {
  const { prisma } = deps
  const { actor, fail, serviceDeps, noStore } = options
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

  app.post('/api/v1/comms/mail/accounts/:source/:accountId/drafts', async (request, reply) => {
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
          }, resolved.composeDeps)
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
          }, resolved.composeDeps)
      noStore(reply)
      return createApiResponse({
        id: action.id, revision: action.revision, contentFingerprint: action.contentFingerprint,
      })
    } catch (error) {
      return fail(reply, error)
    }
  })

  app.patch('/api/v1/comms/mail/accounts/:source/:accountId/drafts/:draftId', async (request, reply) => {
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

  app.get('/api/v1/comms/mail/accounts/:source/:accountId/drafts/:draftId', async (request, reply) => {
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

  app.delete('/api/v1/comms/mail/accounts/:source/:accountId/drafts/:draftId', async (request, reply) => {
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

  app.post('/api/v1/comms/mail/accounts/:source/:accountId/send', async (request, reply) => {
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
          }, resolved.composeDeps)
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
        { ...resolved.composeDeps, emailDocumentLinks: createApiEmailDocumentLinks(),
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
}
