import { routeParams, scalarQuery } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { AgentAccessScope } from '@prisma/client'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { resolveAdminOrigin } from './mcp/oauth.js'
import { discoverOrgProgramAccess } from '../services/mcp-agent/org-program-access.js'
import { connectionTeamNames } from '../services/mcp-agent/agent-teams.js'
import { decideAgentAuthorization } from '../services/mcp-agent/authorization-decision.js'
import { resolveAgentApprovalTenant } from './mcp-agent-approval.js'
import {
  loadPendingAuthorization,
  normalizeUserCode,
  redeemDeviceAuthorization,
  startDeviceAuthorization,
  DEVICE_POLL_INTERVAL_SECONDS,
} from '../services/mcp-agent/device-authorization.js'
import {
  AGENT_CREDENTIAL_TTL_MS,
  revokeAgentAccessCredential,
} from '../services/mcp-agent/agent-credential.js'
import { isMcpAccessInheritanceEnabled } from '../services/mcp-agent/access-inheritance.js'
import { isAdminActor } from '@nessie/schemas'
import type { RouteDeps } from './types.js'
import { authorizeUoaRequest } from '../services/uoa-request-authorization.js'
import { agentGrantDeps, endAgentCredentialGrants } from '../services/mcp-agent/agent-connection-grant.js'
import { refreshAgentAccessCredential } from '../services/mcp-agent/oauth-tokens.js'
import type { MintedAgentCredential } from '../services/mcp-agent/agent-credential.js'
import { MailboxSelectionsSchema, resolveMailboxSelections } from './mcp-agent-mailboxes.js'
import { offerTeamAvatarConsent, TeamAvatarConsentSchema, verifyTeamAvatarConsent } from './mcp-team-avatar-consent.js'

/**
 * Pairing an agent with a person's account (RFC 8628), and managing what that
 * produced.
 *
 * The two device-grant endpoints are `public`: they are reached by an agent
 * that has no credential yet, which is the entire point of a pairing flow. They
 * are not unauthenticated in effect — neither one grants anything until a
 * signed-in human approves the request through the approval routes below, which
 * are ordinary authenticated routes.
 */

const ScopeSchema = z.nativeEnum(AgentAccessScope)

const StartDeviceBodySchema = z.object({
  /** Whatever the client calls itself. Untrusted display text. */
  clientName: z.string().min(1).max(120),
  scopes: z.array(ScopeSchema).min(1),
  /** Ask for an hour-long access token plus a rotating refresh token; only these connections last while used. */
  refresh: z.boolean().optional(),
})

const DeviceTokenBodySchema = z.union([
  z.object({
    deviceCode: z.string().min(1),
    label: z.string().min(1).max(120).optional(),
  }),
  /** A refreshing device client trades its refresh token for a new pair; the old pair stops working. */
  z.object({ grantType: z.literal('refresh_token'), refreshToken: z.string().min(1) }),
])

const ApproveBodySchema = z.object({
  allTeams: z.boolean().default(false),
  approve: z.boolean(),
  /** The approving team's chosen mailboxes, as reviewed selection proofs. */
  mailboxSelections: MailboxSelectionsSchema,
  scopes: z.array(ScopeSchema).default([]),
  userCode: z.string().min(1),
  teamAvatarConsent: TeamAvatarConsentSchema,
})

/** RFC 8628 §3.5 token response; a refreshing client also gets its rotating refresh token. */
const deviceTokenBody = (minted: MintedAgentCredential) => ({
  access_token: minted.token,
  expires_at: minted.credential.expiresAt.toISOString(),
  scope: minted.credential.scopes.join(' '),
  token_type: 'Bearer',
  ...(minted.refreshToken && minted.credential.accessExpiresAt ? {
    refresh_token: minted.refreshToken,
    expires_in: Math.max(0, Math.floor((minted.credential.accessExpiresAt.getTime() - Date.now()) / 1000)),
  } : {}),
})

export const registerMcpAgentAuthRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { config, prisma, requireActorContext, requireOrgAdmin } = deps

  app.post(
    '/mcp/auth/device',
    { config: { public: true } },
    async (request, reply) => {
      const body = parseInput(StartDeviceBodySchema, request.body, reply)
      if (!body) return reply

      const started = await startDeviceAuthorization(prisma, {
        clientName: body.clientName,
        scopes: body.scopes,
        ...(body.refresh === undefined ? {} : { refresh: body.refresh }),
      })

      // The ADMIN origin, not this one. The person approving opens a page in
      // the admin app; sending them to the API origin hands them a URL that
      // serves JSON, and the whole pairing dead-ends there.
      const adminOrigin = resolveAdminOrigin(config)
      if (!adminOrigin) {
        sendApiError(
          reply,
          500,
          'ADMIN_ORIGIN_UNCONFIGURED',
          'This deployment has no admin origin configured, so it cannot tell an agent where to send its human. '
          + 'Set NESSIE_ADMIN_PUBLIC_URL.',
        )
        return reply
      }
      const verificationUri = `${adminOrigin}/settings/security`

      // Snake_case because this half of the exchange is RFC 8628's, and a
      // client implementing the standard reads these names.
      return reply.code(201).send({
        device_code: started.deviceCode,
        expires_in: started.expiresInSeconds,
        interval: started.intervalSeconds,
        user_code: started.userCode,
        verification_uri: verificationUri,
        verification_uri_complete:
          `${verificationUri}?code=${encodeURIComponent(started.userCode)}`,
      })
    },
  )

  app.post(
    '/mcp/auth/token',
    { config: { public: true } },
    async (request, reply) => {
      const body = parseInput(DeviceTokenBodySchema, request.body, reply)
      if (!body) return reply

      const authorizeWithCustody = (organizationId: string, identity: Parameters<typeof authorizeUoaRequest>[1]) =>
        authorizeUoaRequest(organizationId, identity, { assuranceResolver: deps.uoaAssuranceResolver })
      if ('grantType' in body) {
        const refreshed = await refreshAgentAccessCredential(prisma, { refreshToken: body.refreshToken,
          scope: undefined }, authorizeWithCustody, agentGrantDeps(deps))
        if (refreshed.kind !== 'issued') {
          return reply.code(refreshed.kind === 'temporarily_unavailable' ? 503 : 400).send({ error: refreshed.kind })
        }
        return reply.code(200).send(deviceTokenBody(refreshed.credential))
      }
      const result = await redeemDeviceAuthorization(prisma, {
        deviceCode: body.deviceCode,
        ...(body.label === undefined ? {} : { label: body.label }),
      }, authorizeWithCustody, agentGrantDeps(deps))

      if (result.kind === 'issued') return reply.code(201).send(deviceTokenBody(result.credential))

      // RFC 8628 §3.5 keeps every polling outcome at 400 with a
      // machine-readable `error` — including the ones that are not failures at
      // all. A client implementing the standard already knows what each means:
      // keep waiting, back off, or stop.
      return reply.code(400).send({
        error: result.kind,
        ...(result.kind === 'slow_down' ? { interval: DEVICE_POLL_INTERVAL_SECONDS * 2 } : {}),
      })
    },
  )

  // --- The human's side. Ordinary authenticated routes. ----------------------

  app.get('/api/v1/integrations/mcp/agent-access/pending', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const { code } = scalarQuery.parse(request.query)
    if (!code) {
      sendApiError(reply, 400, 'USER_CODE_REQUIRED', 'A pairing code is required')
      return reply
    }

    const pending = await loadPendingAuthorization(prisma, code)
    if (!pending) {
      // One honest answer for unknown, already-decided and expired alike: which
      // of those it was is not something an unauthenticated guesser should be
      // able to learn by trying codes.
      sendApiError(
        reply,
        404,
        'PAIRING_CODE_INVALID',
        'That pairing code is not valid. Ask the agent for a new one.',
      )
      return reply
    }

    const proofId = actorContext.actionContext.uoaIdentity?.assuranceCredentialId
    const proof = proofId ? await prisma.uoaAssuranceCredential.findUnique({ where: { id: proofId },
      select: { expiresAt: true, revokedAt: true } }) : null
    if (proofId && (!proof || proof.revokedAt || proof.expiresAt.getTime() <= Date.now())) {
      return sendApiError(reply, 403, 'UOA_REAUTH_REQUIRED', 'Sign in again to approve this agent.')
    }
    reply.header('Cache-Control', 'private, no-store')
    return createApiResponse({
      clientName: pending.clientName,
      // What the person is actually agreeing to, in the only unit that means
      // anything to them: a date. The TTL lives on the server, so a surface
      // that wants to say "until 7 December" should be told, not left to
      // hardcode ninety days and drift the day that changes.
      credentialExpiresAt: new Date(Math.min(Date.now() + AGENT_CREDENTIAL_TTL_MS,
        proof?.expiresAt.getTime() ?? Number.POSITIVE_INFINITY)).toISOString(),
      // A refreshing connection lives on a UOA grant its own use keeps alive: no fixed date.
      lastsWhileUsed: pending.refreshTokens && Boolean(proofId && config.api.publicUrl),
      requestedScopes: pending.requestedScopes,
      teamAvatarConsent: pending.refreshTokens ? offerTeamAvatarConsent(deps, actorContext, pending.id) : undefined,
    })
  })

  app.post('/api/v1/integrations/mcp/agent-access/decide', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const body = parseInput(ApproveBodySchema, request.body, reply)
    if (!body) return reply

    const pending = await loadPendingAuthorization(prisma, body.userCode)
    if (!pending) {
      sendApiError(
        reply,
        404,
        'PAIRING_CODE_INVALID',
        'That pairing code is not valid. Ask the agent for a new one.',
      )
      return reply
    }

    // The credential will act as this person, in this tenant. Taking the scope
    // from their live session rather than anything the agent proposed is what
    // stops an agent naming a workspace its human cannot reach.
    const tenant = await resolveAgentApprovalTenant(deps, actorContext, {
      approve: body.approve, scopes: body.scopes.filter(scope => pending.requestedScopes.includes(scope)),
    }, reply)
    if (!tenant) return reply
    if (!verifyTeamAvatarConsent(deps, actorContext, { approve: body.approve, refreshable: pending.refreshTokens,
      singleTeam: !body.allTeams, requestId: pending.id, proof: body.teamAvatarConsent }, reply)) return reply
    const mailboxes = await resolveMailboxSelections(deps, actorContext, {
      approve: body.approve, approvedScopes: body.scopes, requestedScopes: pending.requestedScopes,
      tokens: body.mailboxSelections,
    }, reply)
    if (!mailboxes) return reply

    const outcome = await decideAgentAuthorization(prisma, {
      allTeams: body.allTeams,
      approve: body.approve,
      approvedScopes: body.scopes ?? [],
      grant: 'device_code',
      mailboxes,
      organizationId: actorContext.tenant.organizationId,
      projectId: tenant.projectId,
      requestId: pending.id,
      teamId: tenant.teamId,
      teamAvatarUpload: body.teamAvatarConsent !== undefined,
      ...(actorContext.actionContext.uoaIdentity
        ? { uoaIdentity: actorContext.actionContext.uoaIdentity }
        : {}),
      userId: actorContext.actor.actorId,
    })

    if (outcome.kind === 'not_pending') {
      sendApiError(
        reply,
        409,
        'PAIRING_ALREADY_DECIDED',
        'That pairing request was already decided or has expired.',
      )
      return reply
    }

    return createApiResponse({ approved: body.approve })
  })

  app.get('/api/v1/integrations/mcp/agent-access/inheritance', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    if (request.authenticatedWith !== 'session' || actor.actor.actorType !== 'user'
      || actor.actionContext.agentCredentialId
      || (actor.actionContext.effectiveUserId && actor.actionContext.effectiveUserId !== actor.actor.actorId)) {
      return sendApiError(reply, 403, 'SESSION_REQUIRED', 'Sign in to manage MCP access inheritance.')
    }
    const enabled = await isMcpAccessInheritanceEnabled(prisma, actor.actor.actorId)
    return createApiResponse({ enabled })
  })

  app.post('/api/v1/integrations/mcp/agent-access/inheritance', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    if (request.authenticatedWith !== 'session' || actor.actor.actorType !== 'user'
      || actor.actionContext.agentCredentialId
      || (actor.actionContext.effectiveUserId && actor.actionContext.effectiveUserId !== actor.actor.actorId)) {
      return sendApiError(reply, 403, 'SESSION_REQUIRED', 'Sign in to manage MCP access inheritance.')
    }
    const body = parseInput(z.object({ enabled: z.boolean() }).strict(), request.body, reply)
    if (!body) return reply
    const user = await prisma.user.update({
      where: { id: actor.actor.actorId }, data: { mcpAccessInheritanceEnabled: body.enabled },
      select: { mcpAccessInheritanceEnabled: true },
    })
    return createApiResponse({ enabled: user.mcpAccessInheritanceEnabled })
  })

  app.get('/api/v1/integrations/mcp/agent-access/credentials', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const credentials = await prisma.agentAccessCredential.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        allTeams: true, resourceTeamId: true,
        createdAt: true,
        expiresAt: true,
        id: true,
        label: true,
        lastUsedAt: true,
        revokedAt: true,
        scopes: true,
        teamId: true,
        tokenPrefix: true,
      },
      // Their own. An owner-wide view is a separate, deliberate surface — a
      // credential list is a list of live footholds, not general reading.
      where: {
        userId: actorContext.actor.actorId,
      },
    })

    const teams = await connectionTeamNames(prisma, credentials)
    return createApiResponse({
      credentials: credentials.map(({ teamId: homeTeamId, ...credential }) => ({
        homeTeamId,
        ...credential,
        createdAt: credential.createdAt.toISOString(),
        expiresAt: credential.expiresAt.toISOString(),
        lastUsedAt: credential.lastUsedAt?.toISOString() ?? null,
        revokedAt: credential.revokedAt?.toISOString() ?? null,
        teams: teams.get(credential.id) ?? [],
      })),
    })
  })

  app.post('/api/v1/integrations/mcp/agent-access/credentials/:credentialId/revoke', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const { credentialId } = routeParams(request.params, 'credentialId')
    // Your own, or anyone's if you run the organisation. An owner who can see a
    // live foothold and not take it back has a report, not a control — and the
    // moment an owner most needs this is the moment the person who paired it is
    // unreachable.
    const complete = !isAdminActor(actorContext) || await discoverOrgProgramAccess(deps, actorContext, credentialId)
    const reachable = await prisma.agentAccessCredential.findFirst({
      select: { id: true, organizationId: true, userId: true },
      where: {
        id: credentialId,
        OR: [{ userId: actorContext.actor.actorId }, ...(isAdminActor(actorContext)
          ? [{ organizationId: actorContext.tenant.organizationId },
            { reachedOrgIds: { has: actorContext.tenant.organizationId } }] : [])],
      },
    })
    if (!reachable) {
      if (!complete) return sendApiError(reply, 503, 'UOA_AUTHORIZATION_UNAVAILABLE', 'Program access could not be verified. Retry the request.')
      sendApiError(reply, 404, 'AGENT_CREDENTIAL_NOT_FOUND', 'Agent credential not found')
      return reply
    }

    if (reachable.userId !== actorContext.actor.actorId
      && reachable.organizationId !== actorContext.tenant.organizationId) {
      const orgId = actorContext.tenant.organizationId
      const result = await prisma.agentAccessCredential.updateMany({ where: { id: credentialId,
        NOT: { blockedOrgIds: { has: orgId } } },
        data: { blockedOrgIds: { push: orgId } } })
      return createApiResponse({ revoked: result.count > 0 })
    }
    const revoked = await revokeAgentAccessCredential(prisma, {
      credentialId,
      organizationId: reachable.organizationId,
    })
    if (revoked) await endAgentCredentialGrants(prisma, agentGrantDeps(deps), [credentialId])
    return createApiResponse({ revoked })
  })

  /**
   * Every paired agent in the organisation, for whoever runs it.
   *
   * The personal list above is deliberately self-only — a credential list is a
   * list of live footholds, not general reading. That reasoning holds for a
   * colleague and fails for an owner: a member could lend a ninety-day
   * acts-as-them key to an arbitrary program and nobody accountable for the
   * organisation had any way to know it had happened. This is that view, and
   * nothing more — labels, scopes, liveness and whose account it borrows. The
   * token prefix is deliberately absent: an owner needs to know a credential
   * exists and be able to end it, not to tell two of somebody else's apart.
   */
  app.get('/api/v1/integrations/mcp/agent-access/org-credentials', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOrgAdmin(actorContext, reply)) return reply
    const discoveryComplete = await discoverOrgProgramAccess(deps, actorContext)

    const credentials = await prisma.agentAccessCredential.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        allTeams: true,
        createdAt: true,
        expiresAt: true,
        id: true,
        label: true,
        lastUsedAt: true,
        revokedAt: true,
        scopes: true,
        teamId: true,
        userId: true,
      },
      where: { OR: [{ organizationId: actorContext.tenant.organizationId },
        { reachedOrgIds: { has: actorContext.tenant.organizationId },
          NOT: { blockedOrgIds: { has: actorContext.tenant.organizationId } } }] },
    })

    const teams = await connectionTeamNames(prisma, credentials, actorContext.tenant.organizationId)
    const names = actorContext.tenant.teamId && credentials.length
      ? await deps.personDisplays.resolve(prisma, { organizationId: actorContext.tenant.organizationId,
        teamId: actorContext.tenant.teamId, identity: actorContext.actionContext.uoaIdentity,
        userIds: [...new Set(credentials.map(credential => credential.userId))] }) : []
    const people = new Map(names.map(person => [person.userId, person.displayName]))
    return createApiResponse({
      discoveryComplete,
      credentials: credentials.map((credential) => ({
        allTeams: credential.allTeams,
        createdAt: credential.createdAt.toISOString(),
        expiresAt: credential.expiresAt.toISOString(),
        id: credential.id,
        label: credential.label,
        lastUsedAt: credential.lastUsedAt?.toISOString() ?? null,
        revokedAt: credential.revokedAt?.toISOString() ?? null,
        scopes: credential.scopes,
        teams: teams.get(credential.id) ?? [],
        user: {
          displayName: people.get(credential.userId) ?? credential.userId,
          id: credential.userId,
        },
      })),
    })
  })
}

export { normalizeUserCode }
