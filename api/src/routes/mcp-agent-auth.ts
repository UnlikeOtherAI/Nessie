import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { AgentAccessScope } from '@prisma/client'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { resolveAdminOrigin } from './mcp/oauth.js'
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
import { isAdminActor } from '@nessie/schemas'
import type { RouteDeps } from './types.js'
import { authorizeUoaRequest } from '../services/uoa-request-authorization.js'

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
})

const DeviceTokenBodySchema = z.object({
  deviceCode: z.string().min(1),
  label: z.string().min(1).max(120).optional(),
})

const ApproveBodySchema = z.object({
  approve: z.boolean(),
  scopes: z.array(ScopeSchema).default([]),
  userCode: z.string().min(1),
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

      const result = await redeemDeviceAuthorization(prisma, {
        deviceCode: body.deviceCode,
        ...(body.label === undefined ? {} : { label: body.label }),
      }, (organizationId, identity) => authorizeUoaRequest(organizationId, identity,
        { assuranceResolver: deps.uoaAssuranceResolver }))

      if (result.kind === 'issued') {
        return reply.code(201).send({
          access_token: result.credential.token,
          expires_at: result.credential.credential.expiresAt.toISOString(),
          scope: result.credential.credential.scopes.join(' '),
          token_type: 'Bearer',
        })
      }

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

  app.get('/api/mcp/agent-access/pending', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const { code } = request.query as { code?: string }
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
    return createApiResponse({
      clientName: pending.clientName,
      // What the person is actually agreeing to, in the only unit that means
      // anything to them: a date. The TTL lives on the server, so a surface
      // that wants to say "until 7 December" should be told, not left to
      // hardcode ninety days and drift the day that changes.
      credentialExpiresAt: new Date(Math.min(Date.now() + AGENT_CREDENTIAL_TTL_MS,
        proof?.expiresAt.getTime() ?? Number.POSITIVE_INFINITY)).toISOString(),
      requestedScopes: pending.requestedScopes,
    })
  })

  app.post('/api/mcp/agent-access/decide', async (request, reply) => {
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
    const tenant = await resolveAgentApprovalTenant(deps, actorContext, body, reply)
    if (!tenant) return reply

    const outcome = await decideAgentAuthorization(prisma, {
      approve: body.approve,
      approvedScopes: body.scopes ?? [],
      grant: 'device_code',
      organizationId: actorContext.tenant.organizationId,
      projectId: tenant.projectId,
      requestId: pending.id,
      teamId: tenant.teamId,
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

  app.get('/api/mcp/agent-access/credentials', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const credentials = await prisma.agentAccessCredential.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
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
        organizationId: actorContext.tenant.organizationId,
        userId: actorContext.actor.actorId,
      },
    })

    const teams = await connectionTeamNames(prisma, credentials)
    return createApiResponse({
      credentials: credentials.map(({ teamId: _teamId, ...credential }) => ({
        ...credential,
        createdAt: credential.createdAt.toISOString(),
        expiresAt: credential.expiresAt.toISOString(),
        lastUsedAt: credential.lastUsedAt?.toISOString() ?? null,
        revokedAt: credential.revokedAt?.toISOString() ?? null,
        teams: teams.get(credential.id) ?? [],
      })),
    })
  })

  app.post('/api/mcp/agent-access/credentials/:credentialId/revoke', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const { credentialId } = request.params as { credentialId: string }
    // Your own, or anyone's if you run the organisation. An owner who can see a
    // live foothold and not take it back has a report, not a control — and the
    // moment an owner most needs this is the moment the person who paired it is
    // unreachable.
    const reachable = await prisma.agentAccessCredential.findFirst({
      select: { id: true },
      where: {
        id: credentialId,
        organizationId: actorContext.tenant.organizationId,
        ...(isAdminActor(actorContext) ? {} : { userId: actorContext.actor.actorId }),
      },
    })
    if (!reachable) {
      sendApiError(reply, 404, 'AGENT_CREDENTIAL_NOT_FOUND', 'Agent credential not found')
      return reply
    }

    const revoked = await revokeAgentAccessCredential(prisma, {
      credentialId,
      organizationId: actorContext.tenant.organizationId,
    })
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
  app.get('/api/mcp/agent-access/org-credentials', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOrgAdmin(actorContext, reply)) return reply

    const credentials = await prisma.agentAccessCredential.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        createdAt: true,
        expiresAt: true,
        id: true,
        label: true,
        lastUsedAt: true,
        revokedAt: true,
        scopes: true,
        teamId: true,
        // Name and id, never email.
        //
        // `User.displayName` is a documented non-authoritative mirror, re-synced
        // from the provider's claims at login, team switch and refresh, and
        // every comparable surface renders it from the local row. `User.email`
        // is not that: nothing re-syncs it after the row is created, so it is a
        // first-login snapshot that silently goes stale when somebody changes
        // their address at UOA. Rendering it here would put a wrong address on
        // the one screen used to decide whether to end a live acts-as-them
        // credential, while the Members page beside it showed the right one.
        // The id is the join key for a client that wants the live roster.
        user: { select: { displayName: true, id: true } },
      },
      where: { organizationId: actorContext.tenant.organizationId },
    })

    const teams = await connectionTeamNames(prisma, credentials)
    return createApiResponse({
      credentials: credentials.map((credential) => ({
        createdAt: credential.createdAt.toISOString(),
        expiresAt: credential.expiresAt.toISOString(),
        id: credential.id,
        label: credential.label,
        lastUsedAt: credential.lastUsedAt?.toISOString() ?? null,
        revokedAt: credential.revokedAt?.toISOString() ?? null,
        scopes: credential.scopes,
        teams: teams.get(credential.id) ?? [],
        user: {
          displayName: credential.user.displayName,
          id: credential.user.id,
        },
      })),
    })
  })
}

export { normalizeUserCode }
