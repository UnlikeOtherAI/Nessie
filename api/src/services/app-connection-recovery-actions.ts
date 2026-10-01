import type { PrismaClient } from '@prisma/client'
import { TeamScopeError } from '@nessie/db'
import { freshTeamAuthority } from '@nessie/runtime'
import { canStartOAuthForInstance, healthcheckInstance, storeInstanceSecret, testInstance } from '@nessie/mcp-manage'
import type { AppConnectContext } from '@nessie/mcp-manage'
import { isAdminActor } from '@nessie/schemas'
import { getAppConnectionRequestPresenter } from './app-connection-request-presenter.js'
import { emitAuditEvent } from './audit.js'
import { AppConnectionRequestActionError, APP_CONNECTION_REQUEST_ACTION_ERROR_CODES } from './app-connection-request-actions.js'

function refuse(message: string): never {
  throw new AppConnectionRequestActionError(APP_CONNECTION_REQUEST_ACTION_ERROR_CODES.NOT_READY, message)
}

/** Masked browser submission. Keys never become message text, model arguments or response fields. */
export const submitAppConnectionRequestSecret = async (prisma: PrismaClient,
  context: AppConnectContext, requestId: string, secret: string,
): Promise<void> => {
  const { scope } = await freshTeamAuthority()
  if (scope.authorityKind !== 'human_session' || scope.principalKind !== 'user'
    || scope.principalId !== context.actorContext.actor.actorId
    || scope.organizationId !== context.actorContext.tenant.organizationId
    || scope.teamId !== context.actorContext.tenant.teamId) throw new TeamScopeError()
  const card = await getAppConnectionRequestPresenter(prisma, context.actorContext, requestId)
  if (!card || card.status !== 'needs_secret') refuse('This connection is not waiting for a credential.')
  const requestWhere = { id: requestId, organizationId: scope.organizationId, teamId: scope.teamId,
    requestedByUserId: scope.principalId, status: 'needs_secret' as const }
  const offered = await prisma.agentAppConnectionRequest.findFirst({ where: requestWhere,
    select: { mcpInstanceId: true } })
  const candidate = offered?.mcpInstanceId ? await prisma.mcpServerInstance.findFirst({
    where: { id: offered.mcpInstanceId, organizationId: scope.organizationId, teamId: scope.teamId },
    include: { catalogEntry: true },
  }) : null
  if (!candidate || !context.oauth.secretStore || !await canStartOAuthForInstance(prisma,
    scope.organizationId, scope.principalId, candidate)) refuse('This connection cannot accept a credential.')
  const secretStore = context.oauth.secretStore
  if (['oauth2', 'none'].includes(candidate.catalogEntry.authMethod)) refuse('Use the app’s sign-in flow instead.')
  const instance = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`app-connect:${context.actorContext.actor.actorId}:${requestId}`}, 0))`
    await freshTeamAuthority()
    const request = await tx.agentAppConnectionRequest.findFirst({ where: { ...requestWhere,
      mcpInstanceId: candidate.id }, select: { mcpInstanceId: true } })
    if (!request) refuse('This connection is not waiting for a credential.')
    const selected = request.mcpInstanceId ? await tx.mcpServerInstance.findFirst({
      where: { id: request.mcpInstanceId, organizationId: scope.organizationId, teamId: scope.teamId },
      include: { catalogEntry: true },
    }) : null
    if (!selected || selected.scopeType !== candidate.scopeType || selected.scopeId !== candidate.scopeId
      || selected.catalogEntry.id !== candidate.catalogEntry.id
      || selected.catalogEntry.authMethod !== candidate.catalogEntry.authMethod) {
      refuse('This connection cannot accept a credential.')
    }
    if (['oauth2', 'none'].includes(selected.catalogEntry.authMethod)) refuse('Use the app’s sign-in flow instead.')
    await storeInstanceSecret(tx, secretStore, { instance: selected,
      userId: context.actorContext.actor.actorId, access: { role: isAdminActor(context.actorContext) ? 'admin' : 'member' },
      authMethod: selected.catalogEntry.authMethod, authConfig: selected.catalogEntry.authConfig, secret })
    await freshTeamAuthority()
    return selected
  })
  const probeOptions = { secretResolver: context.secretResolver, managerFactory: context.managerFactory,
    probeUserId: context.actorContext.actor.actorId }
  const healthy = instance.scopeType === 'user'
    ? (await testInstance(prisma, instance.organizationId, instance.id, probeOptions)).lifecycleState === 'active'
    : (await healthcheckInstance(prisma, instance.organizationId, instance.id, probeOptions)).healthy
  await freshTeamAuthority()
  await prisma.agentAppConnectionRequest.updateMany({ where: { ...requestWhere, mcpInstanceId: instance.id },
    data: { status: healthy ? 'awaiting_grant' : 'needs_secret', failureCode: healthy ? null : 'CONNECTION_FAILED' } })
  await freshTeamAuthority()
  await emitAuditEvent(prisma, { actorContext: context.actorContext, action: 'mcp.credential.written',
    resourceType: 'mcp_instance', resourceId: instance.id, outcome: 'success', metadata: { placement: 'personal' } })
  if (!healthy) refuse('The app did not accept this credential. Check it and try again.')
}

/** The old resume writer cannot replace an immutable dependency or invent its configured authorizer. */
export const resumeAppConnectionRecovery = async (
  _prisma: PrismaClient, _context: AppConnectContext, _requestId: string,
): Promise<{ resumedCount: number }> => {
  refuse('This recovery cannot resume until its original routine authorization is available.')
}
