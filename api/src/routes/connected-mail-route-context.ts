import { EmailMediaError } from '@nessie/team-admin/email-media'
import { sendEmailMediaError } from '../services/email-media.js'
import { selectedTeamIdOf } from '@nessie/db'
import { ConnectedMailAccountIdSchema, ConnectedMailSourceSchema } from '@nessie/schemas'
import {
  ConnectedMailError,
  GmailDraftError,
  MicrosoftDraftError,
  signaturePersonName,
  UndeliverableRecipientError,
} from '@nessie/team-admin'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { EmailAttachmentError } from '@nessie/runtime'
import { sendApiError } from '../lib/api.js'
import { isOriginAllowed } from '../lib/server-origin-policy.js'
import type { RouteDeps } from './types.js'

export const AccountParamsSchema = z.object({
  accountId: ConnectedMailAccountIdSchema,
  source: ConnectedMailSourceSchema,
}).strict()


const noStore = (reply: { header: (name: string, value: string) => unknown }): void => {
  reply.header('Cache-Control', 'private, no-store')
}

const connectedMailStatus = (error: ConnectedMailError): number => {
  if (error.code === 'NOT_FOUND') return 404
  if (error.code === 'CAPABILITY_UNSUPPORTED' || error.code === 'STALE_CURSOR' || error.code === 'DELIVERY_UNKNOWN') {
    return 409
  }
  if (error.code === 'INVALID_RECIPIENT' || error.code === 'UNSUPPORTED_FILTER') return 400
  if (error.code === 'DELIVERY_REJECTED' || error.code === 'RECIPIENT_DOMAIN_UNREACHABLE') return 422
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

/** The sender is still there to correct the address, so the refusal names each domain. */
export const sendUndeliverableRecipient = (
  reply: Parameters<typeof sendApiError>[0], error: UndeliverableRecipientError,
): void => {
  sendApiError(reply, connectedMailStatus(error), error.code,
    `${error.domains.map(({ domain }) => domain).join(', ')} cannot receive email`, 'to',
    { domains: error.domains })
}

export const createConnectedMailRouteContext = (deps: RouteDeps) => {
  const { requireActorContext, requireUserActor } = deps
  const serviceDeps = {
    encryptionSecret: deps.encryptionKeyRing,
    files: deps.fileService,
    recipientDomainDns: deps.recipientDomainDns,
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
      /** The deps for writing an email: they also read the live name its signature shows. */
      composeDeps: { ...serviceDeps,
        signaturePersonName: signaturePersonName(deps.prisma, context, deps.personDisplays) },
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
    if (error instanceof UndeliverableRecipientError) {
      sendUndeliverableRecipient(reply, error)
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

  return {
    actor,
    fail,
    serviceDeps,
    noStore,
    requireMutation: (request: FastifyRequest, reply: FastifyReply) => requireMailMutationRequest(request, reply, deps),
  }
}
