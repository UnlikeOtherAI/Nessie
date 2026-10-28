import type { PrismaClient } from '@prisma/client'
import { isAdminActor, isAdminRole, RunIdSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { isSelectedTeam } from '@nessie/db'
import { attributionFromActorContext, completeLedgerAttribution, isLedgerEndpoint,
  sanitizeUoaAuthorityFailure, type UoaAuthorityFailure, type LedgerIdentityService } from '@nessie/runtime'

import { hasActiveUserSession } from './refresh-session-management.js'
import { isAuthSessionRevoked } from './auth-session-registry.js'
import type { authorizeUoaRequest } from './uoa-request-authorization.js'

export class ToolGroupEvaluationError extends Error {
  readonly authorityFailure?: UoaAuthorityFailure
  constructor(public readonly code: string, message: string, public readonly statusCode = 403,
    authorityFailure?: UoaAuthorityFailure) {
    super(message)
    this.name = 'ToolGroupEvaluationError'
    this.authorityFailure = sanitizeUoaAuthorityFailure(authorityFailure)
  }
}

export const toolGroupEvaluationScope = (actor: AuthorizedActionContext) => {
  const { teamId, organizationId } = actor.tenant
  const { sessionId, uoaIdentity, agentCredentialId, effectiveUserId, billingOrigin } = actor.actionContext
  if (actor.actor.actorType !== 'user' || !isAdminActor(actor) || !isSelectedTeam(teamId) || !sessionId
    || !uoaIdentity || !uoaIdentity.assuranceCredentialId || uoaIdentity.tokenVersion === null
    || agentCredentialId || billingOrigin
    || (effectiveUserId && effectiveUserId !== actor.actor.actorId)) {
    throw new ToolGroupEvaluationError('EVALUATION_SESSION_REQUIRED', 'Use your own signed-in administrator session in a linked team.')
  }
  return { organizationId, teamId, createdByUserId: actor.actor.actorId, sessionId, identity: uoaIdentity }
}

/** A session is admitted again for every inference turn, including revocation and the exact selected team. */
export const requireToolGroupEvaluationAuthority = async (input: {
  prisma: PrismaClient; actor: AuthorizedActionContext; baseUrl?: string
  ledgerIdentity: LedgerIdentityService | null; authorize: typeof authorizeUoaRequest; spend?: boolean
  /** Server-only UUID of an owned saved project-free campaign with a captured financial origin. */
  billingExecution?: { runId: string }
}) => {
  const scope = toolGroupEvaluationScope(input.actor)
  if (typeof input.authorize !== 'function') {
    throw new ToolGroupEvaluationError('EVALUATION_AUTHORITY_UNAVAILABLE', 'The instance authority resolver is unavailable.', 503)
  }
  if (input.spend && (!input.ledgerIdentity || !isLedgerEndpoint(input.baseUrl))) {
    throw new ToolGroupEvaluationError('EVALUATION_LEDGER_REQUIRED', 'Signed Ledger inference is required.', 503)
  }
  if (!(await hasActiveUserSession(input.prisma, scope.createdByUserId, scope.sessionId))
    || await isAuthSessionRevoked(input.prisma, scope.sessionId)) {
    throw new ToolGroupEvaluationError('EVALUATION_SESSION_REQUIRED', 'This sign-in session has ended.', 401)
  }
  const team = await input.prisma.team.findFirst({ where: { id: scope.teamId, systemManaged: false,
    project: { organizationId: scope.organizationId } }, select: {
    externalTeamId: true, externalOrgId: true,
    project: { select: { organization: { select: { externalOrgId: true } } } },
  } })
  if (!team || team.externalTeamId !== scope.identity.teamId || team.externalOrgId !== scope.identity.organizationId
    || team.project.organization.externalOrgId !== scope.identity.organizationId) {
    throw new ToolGroupEvaluationError('EVALUATION_TEAM_REQUIRED', 'The selected team is no longer available.')
  }
  const live = await input.authorize(scope.identity.organizationId, scope.identity)
  if (live.status === 'unavailable') {
    throw new ToolGroupEvaluationError('EVALUATION_AUTHORITY_UNAVAILABLE', 'Team access could not be verified.',
      503, live.authorityFailure)
  }
  if (live.status !== 'allowed' || !isAdminRole(live.role) || !live.externalTeamIds?.includes(scope.identity.teamId)) {
    throw new ToolGroupEvaluationError('EVALUATION_TEAM_REQUIRED', 'Administrator access to the selected team is required.',
      403, live.status === 'forbidden' ? live.authorityFailure : undefined)
  }
  const attribution = attributionFromActorContext(input.actor, { systemComponent: 'tool-group-evaluation' })
  const usage = completeLedgerAttribution({ ...attribution, ...(input.billingExecution ? {
    runId: RunIdSchema.parse(input.billingExecution.runId), projectId: null,
  } : {}) })
  const headers = input.spend
    ? await input.ledgerIdentity!.requestHeaders(usage, { requireUoaIdentity: true }) : undefined
  return { scope, usage, headers }
}
