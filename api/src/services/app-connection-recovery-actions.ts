import { settleAppConnectionRequest } from './app-connection-continuation.js'
import type { PrismaClient } from '@prisma/client'
import { selectedTeamIdOf, StaleTriggerLaunchError } from '@nessie/db'
import { canStartOAuthForInstance, healthcheckInstance, mcpRoleFromRoles,
  resolveCredentialRef, resolveMcpUserAccess, storeInstanceSecret, testInstance } from '@nessie/mcp-manage'
import type { AppConnectContext } from '@nessie/mcp-manage'
import { isAdminActor } from '@nessie/schemas'
import { isJsonRecord } from '@nessie/runtime'
import { getAppConnectionRequestPresenter, prepareAppConnectionPresenterRead } from './app-connection-request-presenter.js'
import { loadRecoverableAppDependencies } from './app-connection-recovery-state.js'
import { reauthorizeAgentTrigger } from './trigger-reauthorize.js'
import { triggerReportThreadId } from '@nessie/team-admin/agent-source-conversation'
import { lockDispatchSlots } from './trigger-fire-commit.js'
import { dispatchAgentTrigger } from './trigger-dispatch.js'
import { triggerOperationScope } from './trigger-operation-scope.js'
import { checkPolicy } from './policy.js'
import { emitAuditEvent } from './audit.js'
import { AppConnectionRequestActionError, APP_CONNECTION_REQUEST_ACTION_ERROR_CODES } from './app-connection-request-actions.js'

function refuse(message: string): never {
  throw new AppConnectionRequestActionError(APP_CONNECTION_REQUEST_ACTION_ERROR_CODES.NOT_READY, message)
}

/** Masked browser submission. Keys never become message text, model arguments or response fields. */
export const submitAppConnectionRequestSecret = async (prisma: PrismaClient,
  context: AppConnectContext, requestId: string, secret: string, connectionFields?: Record<string, string>,
): Promise<void> => {
  const presenterRead = await prepareAppConnectionPresenterRead(prisma, context.actorContext, requestId)
  const { instance, attemptRevision } = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`app-connect:${context.actorContext.actor.actorId}:${requestId}`}, 0))`
    const client = tx as unknown as PrismaClient
    const card = await getAppConnectionRequestPresenter(client, context.actorContext, requestId, presenterRead)
    if (!card || card.status !== 'needs_secret') refuse('This connection is not waiting for a credential.')
    const request = await tx.agentAppConnectionRequest.findUniqueOrThrow({ where: { id: requestId } })
    const selected = request.mcpInstanceId ? await tx.mcpServerInstance.findFirst({
      where: { id: request.mcpInstanceId, organizationId: context.actorContext.tenant.organizationId },
      include: { catalogEntry: true },
    }) : null
    const teamId = selectedTeamIdOf(context.actorContext.tenant)
    const role = mcpRoleFromRoles(context.actorContext.actor.roles)
    if (!selected || !context.oauth.secretStore || !await canStartOAuthForInstance(client,
      context.actorContext.tenant.organizationId, context.actorContext.actor.actorId, selected, teamId, role,
      context.actorContext)) {
      refuse('This connection cannot accept a credential.')
    }
    if (['oauth2', 'none'].includes(selected.catalogEntry.authMethod)) refuse('Use the app’s sign-in flow instead.')
    const access = await resolveMcpUserAccess(client, context.actorContext.tenant.organizationId,
      context.actorContext.actor.actorId, teamId, role, context.actorContext)
    await storeInstanceSecret(tx, context.oauth.secretStore, { instance: selected,
      userId: context.actorContext.actor.actorId, access,
      authMethod: selected.catalogEntry.authMethod, authConfig: selected.catalogEntry.authConfig,
      defaultTransportConfig: selected.catalogEntry.defaultTransportConfig, secret,
      ...(connectionFields === undefined ? {} : { connectionFields }) })
    return { instance: selected, attemptRevision: request.connectAttemptRevision }
  })
  const probeOptions = { sourceActor: context.actorContext, secretResolver: context.secretResolver,
    managerFactory: context.managerFactory,
    probeUserId: context.actorContext.actor.actorId, probeTeamId: context.actorContext.tenant.teamId }
  const healthy = instance.scopeType === 'user'
    ? (await testInstance(prisma, instance.organizationId, instance.id, probeOptions)).lifecycleState === 'active'
    : (await healthcheckInstance(prisma, instance.organizationId, instance.id, probeOptions)).healthy
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM agent_app_connection_requests WHERE id = ${requestId}::uuid FOR UPDATE`
    const current = await tx.agentAppConnectionRequest.findUniqueOrThrow({ where: { id: requestId } })
    if (current.connectAttemptRevision !== attemptRevision || current.mcpInstanceId !== instance.id
      || !await getAppConnectionRequestPresenter(tx as unknown as PrismaClient,
        context.actorContext, requestId, presenterRead)) refuse('This connection changed. Reload its card.')
    await tx.agentAppConnectionRequest.update({ where: { id: requestId },
      data: { status: healthy ? 'awaiting_grant' : 'needs_secret', failureCode: healthy ? null : 'CONNECTION_FAILED' } })
  })
  await emitAuditEvent(prisma, { actorContext: context.actorContext, action: 'mcp.credential.written',
    resourceType: 'mcp_instance', resourceId: instance.id, outcome: 'success', metadata: { placement: 'personal' } })
  if (healthy) await settleAppConnectionRequest(prisma, requestId, undefined, undefined, context.actorContext)
  if (!healthy) refuse('The app did not accept this credential. Check it and try again.')
}

/** Re-arm and queue one catch-up atomically; repeat clicks return the settled result. */
export const resumeAppConnectionRecovery = async (
  prisma: PrismaClient, context: AppConnectContext, requestId: string,
): Promise<{ resumedCount: number }> => {
  const actor = context.actorContext
  const userId = actor.actor.actorId
  const card = await getAppConnectionRequestPresenter(prisma, actor, requestId)
  if (!card) refuse('This recovery card is no longer available.')
  if (card.recovery?.resumedAt) return { resumedCount: 0 }
  if (card.action !== 'resume') refuse('Reconnect this app before resuming its routines.')
  const request = await prisma.agentAppConnectionRequest.findUniqueOrThrow({ where: { id: requestId } })
  if (!request.mcpInstanceId || !request.recoveryCredentialRef) refuse('This is not a connection recovery card.')
  const instanceId = request.mcpInstanceId
  const teamId = selectedTeamIdOf(actor.tenant)
  const ref = await resolveCredentialRef(prisma, instanceId, {
    userId, organizationId: actor.tenant.organizationId, teamId,
  })
  const health = await healthcheckInstance(prisma, actor.tenant.organizationId, instanceId, {
    sourceActor: actor, probeUserId: userId, probeTeamId: teamId,
    secretResolver: context.secretResolver, managerFactory: context.managerFactory,
  })
  if (!ref || !health.healthy) refuse('This app is still unavailable. Its routines remain paused.')
  const presenterRead = await prepareAppConnectionPresenterRead(prisma, actor, requestId)
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`app-connect:${userId}:${requestId}`}, 0))`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mcp-health:${instanceId}:${ref}`}, 0))`
    const client = tx as unknown as PrismaClient
    const live = await getAppConnectionRequestPresenter(client, actor, requestId, presenterRead)
    if (!live) refuse('Your access to this recovery card changed.')
    if (live.recovery?.resumedAt) return { resumedCount: 0 }
    if (live.action !== 'resume') refuse('This connection changed. Reload its card.')
    const currentRef = await resolveCredentialRef(client, instanceId, {
      userId, organizationId: actor.tenant.organizationId, teamId,
    })
    if (ref !== currentRef) {
      refuse('This connection changed during verification. Try again.')
    }
    const dependencies = await loadRecoverableAppDependencies(client, {
      instanceId, credentialRef: request.recoveryCredentialRef!, organizationId: actor.tenant.organizationId,
      userId, threadId: request.threadId, teamId: selectedTeamIdOf(actor.tenant),
    })
    // A move changes the reporting thread without changing launchRevision.
    // Do not acquire a different slot after taking a trigger lock.
    const targets = dependencies.map(({ trigger }) => {
      const threadId = triggerReportThreadId(trigger)
      if (!trigger.agentId || !threadId) refuse('A routine no longer has a reachable agent.')
      return { agentId: trigger.agentId, threadId, id: trigger.id }
    })
    try {
      await lockDispatchSlots(tx, targets)
    } catch (error) {
      if (error instanceof StaleTriggerLaunchError) refuse('A routine no longer has a reachable agent.')
      throw error
    }
    for (const target of targets.sort((a, b) => a.id.localeCompare(b.id))) {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM agent_triggers WHERE id = ${target.id}::uuid AND agent_id = ${target.agentId}::uuid
          AND COALESCE(report_thread_id, target_thread_id) = ${target.threadId}::uuid FOR NO KEY UPDATE`
      if (!locked.length) refuse('A routine changed. Reload its card.')
    }
    for (const dependency of dependencies) {
      const trigger = dependency.trigger
      if (!trigger.agentId || !trigger.targetChannelId) refuse('A routine no longer has a reachable agent.')
      const binding = await tx.agentBinding.findFirst({
        where: { agentId: trigger.agentId, channelId: trigger.targetChannelId },
      })
      const policy = await checkPolicy(client, actor, 'agent', 'invoke', {
        agentId: trigger.agentId, channelId: trigger.targetChannelId,
      })
      if (!binding || !policy.allowed) refuse('You can no longer run one of these routines.')
      const repaired = await reauthorizeAgentTrigger(prisma, {
        transaction: tx, actorContext: actor, isOrganizationAdmin: isAdminActor(actor),
        operation: { scope: triggerOperationScope(actor, trigger.id), revision: trigger },
        triggerId: trigger.id, expectedHealthRevision: dependency.pausedHealthRevision! })
      if (repaired.kind === 'error') refuse(repaired.message)
      const config = isJsonRecord(trigger.config) ? trigger.config : {}
      const dispatched = await dispatchAgentTrigger(prisma, { transaction: tx, actorContext: actor,
        triggerId: trigger.id, source: 'connector-recovery', dedupeKey: `${instanceId}:${dependency.pausedHealthRevision}`,
        prompt: typeof config.prompt === 'string' ? config.prompt : trigger.description ?? undefined,
        payload: { recovery: { checkSince: card.recovery?.failedAt, catchUp: true } },
      })
      if (dispatched.kind === 'rejected') refuse('A routine cannot run its catch-up. It remains paused.')
      await tx.agentTriggerMcpDependency.update({
        where: { triggerId_instanceId: { triggerId: trigger.id, instanceId } },
        data: { credentialRef: ref, pausedHealthRevision: null } })
      await emitAuditEvent(tx, { actorContext: actor, action: 'trigger.reauthorized', resourceType: 'agent_trigger',
        resourceId: trigger.id, outcome: 'success', metadata: { catchUp: true } })
    }
    await tx.agentAppConnectionRequest.update({ where: { id: requestId }, data: { recoveryResumedAt: new Date(), status: 'ready' } })
    return { resumedCount: dependencies.length }
  }, { timeout: 30_000 })
}
