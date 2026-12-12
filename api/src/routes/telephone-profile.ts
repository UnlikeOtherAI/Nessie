import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import { SmsDomainError, SmsProviderError, type CommsSmsRuntime } from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { UoaBillingError } from '../services/uoa-billing-client.js'
import { CommsSmsSendFailure } from '../services/comms/sms-send.js'
import { changeTelephoneProfile, readTelephoneProfile, startTelephoneVerification,
  TelephoneProfileError, TelephoneProfileNumber, TelephoneProfileVisibility,
} from '../services/voice/telephony/phone-profile.js'
import { guardTelephoneVerification } from './auth-rate-limit.js'
import type { RouteDeps } from './types.js'

const NumberBody = z.object({ number: TelephoneProfileNumber }).strict()
const CodeBody = z.object({ challengeId: z.string().uuid(), code: z.string().regex(/^[0-9]{6}$/) }).strict()
const VisibilityBody = z.object({ visibility: TelephoneProfileVisibility }).strict()

const profileError = (reply: FastifyReply, error: unknown) => {
  if (error instanceof UoaBillingError) return sendApiError(reply, error.statusCode, error.code, error.message)
  if (error instanceof SmsDomainError || error instanceof CommsSmsSendFailure) {
    return sendApiError(reply, error.status, error.code, error.message)
  }
  if (error instanceof TelephoneProfileError) return sendApiError(reply, error.status, error.code, error.message)
  if (error instanceof SmsProviderError) return sendApiError(reply, 503, error.code,
    'Phone verification is temporarily unavailable')
  throw error
}

/** A personal UOA profile relay. All endpoints require the signed-in person's current SSO team. */
export const registerTelephoneProfileRoutes = (
  app: FastifyInstance, deps: RouteDeps, sms: CommsSmsRuntime | null,
): void => {
  const actorFor = (request: Parameters<typeof deps.requireActorContext>[0], reply: FastifyReply) => {
    const actor = deps.requireActorContext(request, reply)
    return actor && deps.requireUserActor(actor, reply) ? actor : null
  }
  const allowVerification = async (actor: NonNullable<ReturnType<typeof actorFor>>,
    request: Parameters<typeof actorFor>[0], reply: FastifyReply) => {
    const result = await guardTelephoneVerification(deps.rateLimiter, deps.config, actor,
      { ip: request.ip, userAgent: request.headers['user-agent'] })
    if (result.allowed) return true
    reply.header('retry-after', String(result.retryAfterSeconds))
    sendApiError(reply, 429, 'RATE_LIMITED', 'Too many requests')
    return false
  }
  app.get('/api/v1/comms/voice/telephone/profile', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    reply.header('cache-control', 'private, no-store')
    try { return createApiResponse(await readTelephoneProfile(deps, sms, actor)) }
    catch (error) { return profileError(reply, error) }
  })
  app.post('/api/v1/comms/voice/telephone/profile/start', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    const body = parseInput(NumberBody, request.body, reply)
    if (!body) return reply
    if (!await allowVerification(actor, request, reply)) return reply
    reply.header('cache-control', 'private, no-store')
    try { return createApiResponse(await startTelephoneVerification(deps, sms, actor, body.number)) }
    catch (error) { return profileError(reply, error) }
  })
  app.post('/api/v1/comms/voice/telephone/profile', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    const body = parseInput(NumberBody, request.body, reply)
    if (!body) return reply
    reply.header('cache-control', 'private, no-store')
    try { return createApiResponse(await changeTelephoneProfile(deps, actor,
      { action: 'set', number: body.number })) }
    catch (error) { return profileError(reply, error) }
  })
  app.post('/api/v1/comms/voice/telephone/profile/verify', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    const body = parseInput(CodeBody, request.body, reply)
    if (!body) return reply
    if (!await allowVerification(actor, request, reply)) return reply
    reply.header('cache-control', 'private, no-store')
    try { return createApiResponse(await changeTelephoneProfile(deps, actor,
      { action: 'verify', ...body })) }
    catch (error) { return profileError(reply, error) }
  })
  app.post('/api/v1/comms/voice/telephone/profile/visibility', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    const body = parseInput(VisibilityBody, request.body, reply)
    if (!body) return reply
    reply.header('cache-control', 'private, no-store')
    try { return createApiResponse(await changeTelephoneProfile(deps, actor,
      { action: 'visibility', ...body })) }
    catch (error) { return profileError(reply, error) }
  })
  app.delete('/api/v1/comms/voice/telephone/profile', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    reply.header('cache-control', 'private, no-store')
    try { return createApiResponse(await changeTelephoneProfile(deps, actor, { action: 'remove' })) }
    catch (error) { return profileError(reply, error) }
  })
}
