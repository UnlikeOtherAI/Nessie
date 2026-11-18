import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { verifySessionToken } from '../auth/session.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { readAccountSlot, readRefreshCookie } from '../lib/refresh-cookie.js'
import { readReplayableRefreshSession } from '../services/signed-in-scope.js'
import { mintTenantHandoffProof, readHandoffTarget, verifyHandoffTarget } from '../services/browser-handoff.js'
import { UoaRosterUnavailableError, type UoaRosterDeps } from '../services/uoa-org-roster.js'
import type { UoaDirectoryRefreshDeps } from '../services/uoa-directory-refresh.js'
import { browserHandoffDepsOf } from './auth-browser-handoff.js'
import type { RouteDeps } from './types.js'

const InputSchema = z.object({ targetOrigin: z.string().url() }).strict()

/** Preserve this exact sign-in when an authenticated browser changes origins. */
export const registerAuthTenantHandoffRoute = (
  app: FastifyInstance, deps: RouteDeps, rosterDeps: UoaRosterDeps = {},
  directoryDeps: UoaDirectoryRefreshDeps = {},
): void => {
  const base = browserHandoffDepsOf(deps)
  const handoffDeps = { ...base, rosterDeps: { ...base.rosterDeps, ...rosterDeps },
    directoryDeps: { ...base.directoryDeps, ...directoryDeps } }
  app.post('/api/auth/tenant-handoff', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    if (!deps.requireUserActor(actor, reply)) return reply
    const body = parseInput(InputSchema, request.body, reply)
    if (!body) return reply
    const target = readHandoffTarget(body.targetOrigin, handoffDeps, { originOnly: true })
    if (!target) return sendApiError(reply, 400, 'HANDOFF_TARGET_INVALID', 'Choose a permitted team address.')
    const bearer = deps.getAuthorizationToken(request)
    const verified = bearer ? (await verifySessionToken(bearer, deps.authSecret)) : null
    const raw = readRefreshCookie(request)
    // Another tab may have rotated after this request captured its cookie.
    // Inspect only the exact replay chain ordinary refresh would accept;
    // issuance never rotates, extends replay protection or revokes a family.
    const record = raw ? await readReplayableRefreshSession(deps.prisma, raw, deps.authSecret, new Date()) : null
    if (!verified?.ok || !record || record.userId !== verified.claims.sub
      || record.userId !== actor.actor.actorId || record.sessionId !== verified.claims.sid
      || record.providerId !== verified.claims.providerId || record.providerType !== verified.claims.providerType) {
      return sendApiError(reply, 401, 'HANDOFF_SESSION_INVALID', 'Sign in again to open this team address.')
    }
    let verdict: Awaited<ReturnType<typeof verifyHandoffTarget>>
    try {
      verdict = await verifyHandoffTarget(target, {
        identity: actor.actionContext.uoaIdentity, organizationId: actor.tenant.organizationId, userId: record.userId,
        app: verified.claims.app,
      }, handoffDeps, { pathTeam: false })
    } catch (error) {
      if (!(error instanceof UoaRosterUnavailableError)) throw error
      return sendApiError(reply, 503, 'UOA_AUTHORIZATION_UNAVAILABLE', 'This team address could not be verified.')
    }
    if (!verdict.held) {
      return verdict.tenant
        ? sendApiError(reply, 403, 'HANDOFF_TARGET_UNAVAILABLE', 'This team address is unavailable.')
        : sendApiError(reply, 400, 'HANDOFF_TARGET_INVALID', 'Choose a permitted team address.')
    }
    reply.header('Cache-Control', 'no-store')
    return createApiResponse({ proof: mintTenantHandoffProof({
      accountSlot: readAccountSlot(request), familyId: record.familyId, sessionId: record.sessionId,
      tokenVersion: verified.claims.tv ?? 0, userId: record.userId,
    }, target.origin, verdict.team, deps.authSecret) })
  })
}
