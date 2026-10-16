import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import { UoaEntitlementAuthorizationError } from '@nessie/runtime'
import { EmailTriggerReplyRequestSchema } from '@nessie/schemas'
import { emailTriggerReplyConsent, EmailTriggerReplyError, EmailTriggerReplyConflict, SEND_GRANT_DURATIONS } from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'

type TriggerEmailReplyDeps = Pick<RouteDeps, 'prisma' | 'requireActorContext'>

const ParamsSchema = z.object({ triggerId: z.string().uuid(), consentId: z.string().uuid().optional() })
const ApproveSchema = z.object({ duration: z.enum(SEND_GRANT_DURATIONS) }).strict()
const refuse = (error: unknown, reply: FastifyReply) => {
  if (error instanceof EmailTriggerReplyConflict) {
    sendApiError(reply, 409, 'EMAIL_REPLY_PERMISSION_EXISTS', error.message, undefined, {
      reviewUrl: `/admin/automations/triggers/${error.triggerId}`,
    })
  } else if (error instanceof EmailTriggerReplyError) {
    sendApiError(reply, 404, 'TRIGGER_NOT_FOUND', 'This email trigger is not available.')
  } else if (error instanceof UoaEntitlementAuthorizationError && error.kind === 'unavailable') {
    sendApiError(reply, 503, 'UOA_AUTHORIZATION_UNAVAILABLE', 'Your team access could not be confirmed. Try again.')
  } else throw error
  return reply
}

/** Approval is an owner HTTP action. The assistant's corresponding tools cannot call it. */
export const registerEmailTriggerReplyRoutes = (app: FastifyInstance, deps: TriggerEmailReplyDeps): void => {
  app.get('/api/triggers/:triggerId/email-replies', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    const params = parseInput(ParamsSchema, request.params, reply, 'params')
    if (!actor || !params) return reply
    try { return createApiResponse(await emailTriggerReplyConsent(deps.prisma, actor, params.triggerId)) }
    catch (error) { return refuse(error, reply) }
  })
  app.post('/api/triggers/:triggerId/email-replies/request', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    const params = parseInput(ParamsSchema, request.params, reply, 'params')
    const input = parseInput(EmailTriggerReplyRequestSchema, request.body, reply, 'body')
    if (!actor || !params || !input) return reply
    try { return createApiResponse(await emailTriggerReplyConsent(deps.prisma, actor, params.triggerId,
      { kind: 'request', input })) } catch (error) { return refuse(error, reply) }
  })
  app.post('/api/triggers/:triggerId/email-replies/:consentId/approve', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    const params = parseInput(ParamsSchema, request.params, reply, 'params')
    const input = parseInput(ApproveSchema, request.body, reply, 'body')
    if (!actor || !params?.consentId || !input) return reply
    // A paired agent credential cannot activate even when it acts as the owner.
    if (actor.actionContext.agentCredentialId || actor.actor.actorType !== 'user') {
      sendApiError(reply, 403, 'OWNER_CONFIRMATION_REQUIRED', 'Review this permission yourself to allow replies.')
      return reply
    }
    try { return createApiResponse(await emailTriggerReplyConsent(deps.prisma, actor, params.triggerId,
      { kind: 'approve', consentId: params.consentId, duration: input.duration })) }
    catch (error) { return refuse(error, reply) }
  })
  app.post('/api/triggers/:triggerId/email-replies/:consentId/revoke', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    const params = parseInput(ParamsSchema, request.params, reply, 'params')
    if (!actor || !params?.consentId) return reply
    try { return createApiResponse(await emailTriggerReplyConsent(deps.prisma, actor, params.triggerId,
      { kind: 'revoke', consentId: params.consentId })) } catch (error) { return refuse(error, reply) }
  })
}
