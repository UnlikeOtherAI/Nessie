import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { verifySessionToken } from '../auth/session.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { readAccountSlot, readRefreshCookie } from '../lib/refresh-cookie.js'
import { isOriginAllowed } from '../lib/server-origin-policy.js'
import { readReplayableRefreshSession } from '../services/signed-in-scope.js'
import { issueTenantSessionHandoff } from '../services/tenant-session-handoff.js'
import { parseTenantHost } from '../services/tenant-host-parser.js'
import { readActorUoaTeams } from '../services/tenant-host-team-access.js'
import { resolveUoaOrgHost, resolveUoaTeamHost, UoaRosterUnavailableError,
  type UoaRosterDeps } from '../services/uoa-org-roster.js'
import type { UoaDirectoryRefreshDeps } from '../services/uoa-directory-refresh.js'
import type { RouteDeps } from './types.js'

const InputSchema = z.object({ targetOrigin: z.string().url() }).strict()

/** Preserve this exact sign-in when an authenticated browser changes origins. */
export const registerAuthTenantHandoffRoute = (
  app: FastifyInstance, deps: RouteDeps, rosterDeps: UoaRosterDeps = {},
  directoryDeps: UoaDirectoryRefreshDeps = {},
): void => {
  rosterDeps = { assuranceResolver: deps.uoaAssuranceResolver, ...rosterDeps }
  directoryDeps = { assuranceResolver: deps.uoaAssuranceResolver, ...directoryDeps }
  app.post('/api/auth/tenant-handoff', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    if (!deps.requireUserActor(actor, reply)) return reply
    const body = parseInput(InputSchema, request.body, reply)
    if (!body) return reply
    const target = new URL(body.targetOrigin)
    if (target.origin !== body.targetOrigin || target.username || target.password
      || !['http:', 'https:'].includes(target.protocol)
      || (deps.config.mode !== 'local' && target.protocol !== 'https:')
      || !isOriginAllowed({ allowedOrigins: deps.allowedCorsOrigins, mode: deps.config.mode,
        origin: target.origin, teamHostBaseDomain: deps.teamHostBaseDomain })) {
      return sendApiError(reply, 400, 'HANDOFF_TARGET_INVALID', 'Choose a permitted team address.')
    }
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
    const tenant = parseTenantHost(target.hostname, deps.teamHostBaseDomain)
    if (tenant) {
      try {
        const teams = await readActorUoaTeams(deps.prisma, {
          identity: actor.actionContext.uoaIdentity, organizationId: actor.tenant.organizationId,
          userId: record.userId,
        }, directoryDeps)
        const resolved = tenant.kind === 'team'
          ? await resolveUoaTeamHost({ orgSlug: tenant.orgSlug, teamSlug: tenant.teamSlug }, rosterDeps)
          : await resolveUoaOrgHost({ orgSlug: tenant.orgSlug }, rosterDeps)
        const held = resolved && teams.some((team) => team.organizationId === resolved.externalOrgId
          && (!('externalTeamId' in resolved) || team.teamId === resolved.externalTeamId))
        if (!held) return sendApiError(reply, 403, 'HANDOFF_TARGET_UNAVAILABLE', 'This team address is unavailable.')
      } catch (error) {
        if (!(error instanceof UoaRosterUnavailableError)) throw error
        return sendApiError(reply, 503, 'UOA_AUTHORIZATION_UNAVAILABLE', 'This team address could not be verified.')
      }
    } else if (!deps.allowedCorsOrigins.has(target.origin)) {
      return sendApiError(reply, 400, 'HANDOFF_TARGET_INVALID', 'Choose a permitted team address.')
    }
    reply.header('Cache-Control', 'no-store')
    return createApiResponse({ proof: issueTenantSessionHandoff({
      accountSlot: readAccountSlot(request), familyId: record.familyId, sessionId: record.sessionId,
      targetOrigin: target.origin, tokenVersion: verified.claims.tv ?? 0, userId: record.userId,
    }, deps.authSecret) })
  })
}
