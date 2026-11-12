import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import { SmsDomainError, SmsProviderError, type CommsSmsRuntime } from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { UoaBillingError } from '../services/uoa-billing-client.js'
import { CommsSmsSendFailure } from '../services/comms/sms-send.js'
import { changeTelephoneProfile, readTelephoneProfile, startTelephoneVerification,
  TelephoneProfileError } from '../services/voice/telephony/phone-profile.js'
import { guardAuthRequest, rateLimitFor } from './auth-rate-limit.js'
import type { RouteDeps } from './types.js'

const NumberBody = z.object({ number: z.string().regex(/^\+[1-9][0-9]{6,14}$/) }).strict()
const CodeBody = z.object({ challengeId: z.string().uuid(), code: z.string().regex(/^[0-9]{6}$/) }).strict()
const VisibilityBody = z.object({ visibility: z.enum(['private', 'team']) }).strict()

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
  app.get('/api/voice/telephone/profile', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    reply.header('cache-control', 'private, no-store')
    try { return createApiResponse(await readTelephoneProfile(deps.prisma, sms, actor, deps.uoaAssuranceResolver)) }
    catch (error) { return profileError(reply, error) }
  })
  app.post('/api/voice/telephone/profile/start', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    const body = parseInput(NumberBody, request.body, reply)
    if (!body) return reply
    if (!await guardAuthRequest(deps.rateLimiter,
      rateLimitFor(deps.config, 'telephoneVerificationIp'), request, reply, {
        account: rateLimitFor(deps.config, 'telephoneVerificationAccount'),
        accountIdentity: actor.actor.actorId, auditContext: actor,
      })) return reply
    reply.header('cache-control', 'private, no-store')
    try { return createApiResponse(await startTelephoneVerification(
      deps.prisma, sms, actor, body.number, deps.uoaAssuranceResolver)) }
    catch (error) { return profileError(reply, error) }
  })
  app.post('/api/voice/telephone/profile', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    const body = parseInput(NumberBody, request.body, reply)
    if (!body) return reply
    reply.header('cache-control', 'private, no-store')
    try { return createApiResponse(await changeTelephoneProfile(deps.prisma, actor,
      { action: 'set', number: body.number }, deps.uoaAssuranceResolver)) }
    catch (error) { return profileError(reply, error) }
  })
  app.post('/api/voice/telephone/profile/verify', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    const body = parseInput(CodeBody, request.body, reply)
    if (!body) return reply
    if (!await guardAuthRequest(deps.rateLimiter,
      rateLimitFor(deps.config, 'telephoneVerificationIp'), request, reply, {
        account: rateLimitFor(deps.config, 'telephoneVerificationAccount'),
        accountIdentity: actor.actor.actorId, auditContext: actor,
      })) return reply
    reply.header('cache-control', 'private, no-store')
    try { return createApiResponse(await changeTelephoneProfile(deps.prisma, actor,
      { action: 'verify', ...body }, deps.uoaAssuranceResolver)) }
    catch (error) { return profileError(reply, error) }
  })
  app.post('/api/voice/telephone/profile/visibility', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    const body = parseInput(VisibilityBody, request.body, reply)
    if (!body) return reply
    reply.header('cache-control', 'private, no-store')
    try { return createApiResponse(await changeTelephoneProfile(deps.prisma, actor,
      { action: 'visibility', ...body }, deps.uoaAssuranceResolver)) }
    catch (error) { return profileError(reply, error) }
  })
  app.delete('/api/voice/telephone/profile', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    reply.header('cache-control', 'private, no-store')
    try { return createApiResponse(await changeTelephoneProfile(deps.prisma, actor, { action: 'remove' }, deps.uoaAssuranceResolver)) }
    catch (error) { return profileError(reply, error) }
  })
}
