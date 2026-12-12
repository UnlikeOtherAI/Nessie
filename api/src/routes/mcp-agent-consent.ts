import type { FastifyInstance } from 'fastify'
import { AgentAccessScope } from '@prisma/client'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { resolvePublicOrigin } from '../lib/public-origin.js'
import { resolveAgentApprovalTenant } from './mcp-agent-approval.js'
import { MailboxSelectionsSchema, resolveMailboxSelections } from './mcp-agent-mailboxes.js'
import { offerTeamAvatarConsent, TeamAvatarConsentSchema, verifyTeamAvatarConsent } from './mcp-team-avatar-consent.js'
import { AGENT_CREDENTIAL_TTL_MS } from '../services/mcp-agent/agent-credential.js'
import { decideAgentAuthorization } from '../services/mcp-agent/authorization-decision.js'
import { decisionRedirect, loadPendingOAuthAuthorization } from '../services/mcp-agent/authorization-code.js'
import {
  authorizationInProgress,
  authorizationTeamsProgress,
  cancelAgentAuthorization,
  finishAgentAuthorization,
  recordAuthorizationTeam,
  skipAuthorizationTeam,
} from '../services/mcp-agent/authorization-teams.js'
import type { RouteDeps } from './types.js'

/**
 * The person's side of the OAuth grant: the consent screen's routes.
 *
 * Ordinary authenticated routes, reached from the admin's Programs page after
 * `GET /mcp/oauth/authorize` sent the browser there. Allowing a program into
 * more than the current team is three steps — decide here, record each further
 * team from a session in it, finish — so that every team's UOA identity comes
 * from a real session in that team (authorization-teams.ts).
 */

const PendingQuerySchema = z.object({ request: z.string().uuid() })

const DecideBodySchema = z.object({
  allTeams: z.boolean().default(false),
  /** Further teams, as the team picker named them; recorded one switch at a time. */
  additionalTeams: z.array(z.object({
    organizationRef: z.string().trim().min(1).max(200),
    teamRef: z.string().trim().min(1).max(200),
  })).default([]),
  approve: z.boolean(),
  /** The approving team's chosen mailboxes, as reviewed selection proofs. */
  mailboxSelections: MailboxSelectionsSchema,
  requestId: z.string().uuid(),
  scopes: z.array(z.nativeEnum(AgentAccessScope)).default([]),
  teamAvatarConsent: TeamAvatarConsentSchema,
})

const RequestBodySchema = z.object({ requestId: z.string().uuid() })

const TeamStepBodySchema = RequestBodySchema.extend({
  /** This team's chosen mailboxes, from a session in this team. Ignored on a skip. */
  mailboxSelections: MailboxSelectionsSchema,
  /** A chosen team the person could not open, dropped instead of recorded. */
  skip: z.string().trim().min(1).max(200).optional(),
})

const ALREADY_DECIDED = 'That sign-in request was already decided or has expired.'

export const registerMcpAgentConsentRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { config, prisma, requireActorContext } = deps

  app.get('/api/v1/integrations/mcp/agent-access/authorization', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const query = parseInput(PendingQuerySchema, request.query, reply)
    if (!query) return reply

    const pending = await loadPendingOAuthAuthorization(prisma, query.request, actorContext.actor.actorId)
    const progress = pending?.inProgress
      ? await authorizationTeamsProgress(prisma, { requestId: pending.id, userId: actorContext.actor.actorId })
      : null
    // An approval in progress that has no progress any more finished between
    // the two reads: it is as answered as any other decided request, and
    // must not read as a fresh decision to make.
    if (!pending || (pending.inProgress && !progress)) {
      sendApiError(
        reply,
        404,
        'AUTHORIZATION_REQUEST_INVALID',
        'That sign-in request is not valid any more. Start connecting again from the program.',
      )
      return reply
    }
    reply.header('Cache-Control', 'private, no-store')
    const selectedResource = !pending.resourceTeamId || pending.resourceTeamId === actorContext.tenant.teamId
      || pending.resourceTeamId === actorContext.actionContext.uoaIdentity?.teamId
    return createApiResponse({
      resourceTeamId: pending.resourceTeamId, allTeams: pending.allTeams,
      clientName: pending.clientName,
      credentialExpiresAt: new Date(Date.now() + AGENT_CREDENTIAL_TTL_MS).toISOString(),
      // OAuth clients refresh, so a UOA-bound connection lives on a grant its own use keeps alive.
      lastsWhileUsed: Boolean(actorContext.actionContext.uoaIdentity?.assuranceCredentialId
        && deps.config.api.publicUrl),
      // Present only while this person's approval is stepping through teams.
      ...(progress ? { progress } : {}),
      // Where the person's browser goes next. The host is the one fact on this
      // screen the program could not simply claim, so it is what they check.
      redirectHost: new URL(pending.redirectUri).host,
      requestedScopes: pending.requestedScopes,
      teamAvatarConsent: !pending.chatgpt && !progress && selectedResource
        ? offerTeamAvatarConsent(deps, actorContext, pending.id) : undefined,
    })
  })

  app.get('/api/v1/integrations/mcp/agent-access/authorization/in-progress', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    return createApiResponse({
      requestId: await authorizationInProgress(prisma, actorContext.actor.actorId),
    })
  })

  app.post('/api/v1/integrations/mcp/agent-access/authorization/decide', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const body = parseInput(DecideBodySchema, request.body, reply)
    if (!body) return reply

    const pending = await loadPendingOAuthAuthorization(prisma, body.requestId, actorContext.actor.actorId)
    if (!pending) {
      sendApiError(reply, 409, 'PAIRING_ALREADY_DECIDED', ALREADY_DECIDED)
      return reply
    }

    const tenant = await resolveAgentApprovalTenant(deps, actorContext, {
      approve: body.approve, scopes: body.scopes.filter(scope => pending.requestedScopes.includes(scope)),
    }, reply)
    if (!tenant) return reply
    if (body.approve && pending.resourceTeamId && pending.resourceTeamId !== tenant.teamId
      && pending.resourceTeamId !== actorContext.actionContext.uoaIdentity?.teamId) {
      return sendApiError(reply, 409, 'OAUTH_TEAM_REQUIRED', 'Switch to the team named by the program and approve again.')
    }
    if (!verifyTeamAvatarConsent(deps, actorContext, { approve: body.approve, refreshable: true,
      singleTeam: !pending.chatgpt && !body.allTeams && body.additionalTeams.length === 0, requestId: pending.id,
      proof: body.teamAvatarConsent }, reply)) return reply
    const mailboxes = await resolveMailboxSelections(deps, actorContext, {
      approve: body.approve, approvedScopes: body.scopes, requestedScopes: pending.requestedScopes,
      tokens: body.mailboxSelections,
    }, reply)
    if (!mailboxes) return reply

    const outcome = await decideAgentAuthorization(prisma, {
      approve: body.approve,
      approvedScopes: body.scopes,
      allTeams: !pending.resourceTeamId && body.allTeams,
      grant: 'authorization_code',
      mailboxes,
      organizationId: actorContext.tenant.organizationId,
      ...(body.approve && !pending.resourceTeamId ? { pendingTeams: body.additionalTeams } : {}),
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
      sendApiError(reply, 409, 'PAIRING_ALREADY_DECIDED', ALREADY_DECIDED)
      return reply
    }
    if (outcome.kind === 'teams_pending') {
      // Nothing goes back to the program yet: the admin steps through the
      // remaining teams, then finishes.
      return createApiResponse({ approved: true, redirectTo: null, remaining: body.additionalTeams })
    }

    const redirectTo = await decisionRedirect(
      prisma,
      { issuer: resolvePublicOrigin(request, config), requestId: pending.id },
      outcome.authorizationCode
        ? { code: outcome.authorizationCode }
        : { error: 'access_denied', error_description: 'The person did not allow this program.' },
    )
    return createApiResponse({ approved: body.approve, redirectTo, remaining: [] })
  })

  /**
   * Record the team this session is in on the approval its person started.
   * The same preconditions as the first team apply to each further one: the
   * pairing switch may be locked for this team, and a document scope needs
   * this team's own SSO identity.
   */
  app.post('/api/v1/integrations/mcp/agent-access/authorization/teams', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const body = parseInput(TeamStepBodySchema, request.body, reply)
    if (!body) return reply

    if (body.skip) {
      const remaining = await skipAuthorizationTeam(prisma, {
        requestId: body.requestId,
        teamRef: body.skip,
        userId: actorContext.actor.actorId,
      })
      if (!remaining) {
        sendApiError(reply, 409, 'PAIRING_ALREADY_DECIDED', ALREADY_DECIDED)
        return reply
      }
      return createApiResponse({ remaining })
    }

    const approval = await prisma.agentAuthorizationRequest.findFirst({
      select: { approvedScopes: true, requestedScopes: true },
      where: { approvedByUserId: actorContext.actor.actorId, id: body.requestId, status: 'pending' },
    })
    if (!approval) {
      sendApiError(reply, 409, 'PAIRING_ALREADY_DECIDED', ALREADY_DECIDED)
      return reply
    }
    const tenant = await resolveAgentApprovalTenant(
      deps,
      actorContext,
      { approve: true, scopes: approval.approvedScopes },
      reply,
    )
    if (!tenant) return reply

    const mailboxes = await resolveMailboxSelections(deps, actorContext, {
      approve: true, approvedScopes: approval.approvedScopes, requestedScopes: approval.requestedScopes,
      tokens: body.mailboxSelections,
    }, reply)
    if (!mailboxes) return reply

    const outcome = await recordAuthorizationTeam(prisma, { actorContext, mailboxes, requestId: body.requestId })
    if (outcome.kind === 'not_pending') {
      sendApiError(reply, 409, 'PAIRING_ALREADY_DECIDED', ALREADY_DECIDED)
      return reply
    }
    if (outcome.kind === 'not_chosen') {
      sendApiError(reply, 409, 'AUTHORIZATION_TEAM_NOT_CHOSEN', 'This team was not one chosen for the program.')
      return reply
    }
    return createApiResponse({ remaining: outcome.remaining })
  })

  app.post('/api/v1/integrations/mcp/agent-access/authorization/finish', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const body = parseInput(RequestBodySchema, request.body, reply)
    if (!body) return reply

    const finished = await finishAgentAuthorization(prisma, {
      requestId: body.requestId,
      userId: actorContext.actor.actorId,
    })
    if (!finished) {
      sendApiError(reply, 409, 'PAIRING_ALREADY_DECIDED', ALREADY_DECIDED)
      return reply
    }
    const redirectTo = await decisionRedirect(
      prisma,
      { issuer: resolvePublicOrigin(request, config), requestId: body.requestId },
      { code: finished.code },
    )
    return createApiResponse({ approved: true, redirectTo, remaining: [] })
  })

  app.post('/api/v1/integrations/mcp/agent-access/authorization/cancel', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const body = parseInput(RequestBodySchema, request.body, reply)
    if (!body) return reply

    const cancelled = await cancelAgentAuthorization(prisma, {
      requestId: body.requestId,
      userId: actorContext.actor.actorId,
    })
    if (!cancelled) {
      sendApiError(reply, 409, 'PAIRING_ALREADY_DECIDED', ALREADY_DECIDED)
      return reply
    }
    const redirectTo = await decisionRedirect(
      prisma,
      { issuer: resolvePublicOrigin(request, config), requestId: body.requestId },
      { error: 'access_denied', error_description: 'The person did not allow this program.' },
    )
    return createApiResponse({ approved: false, redirectTo, remaining: [] })
  })
}
