import { prepareSavedActorAuthority, type HumanAuthorityAdmission } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { announceAppConnectionRequest } from './app-connection-announce.js'
import { getAppConnectionRequestPresenter, prepareAppConnectionPresenterRead } from './app-connection-request-presenter.js'
import { drainPendingThreadMessagesBestEffort } from '@nessie/db'
import { announceEndedRun, type CardSweepDeps } from './agent-card-sweep.js'
import type { EndedCardRun } from './agent-card-expiry.js'
import { z } from 'zod'
import { endRunWaitingOnExpiredCard } from './agent-card-expiry.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import { AgentCardResumeStateSchema } from './agent-cards.js'
import { resumeSuspendedRun, ResumeRollback } from '@nessie/team-admin'
import { prepareCheckpointEvidence } from '@nessie/worker/checkpoint-admission'
import { firstPartyProviderOf, firstPartyToolDescriptors, readFirstPartyTenant, setAgentExplicitToolAccessEntries } from '@nessie/mcp-manage'

/** The completion sweep also recovers a callback that won before the worker parked. */
export const settleAppConnectionRequest = async (
  prisma: PrismaClient, requestId: string, realtime?: CardSweepDeps,
  humanAuthority?: HumanAuthorityAdmission, reader?: AuthorizedActionContext,
): Promise<void> => {
  const request = await prisma.agentAppConnectionRequest.findUnique({ where: { id: requestId },
    include: { mcpInstance: { include: {
      toolRegistryEntries: { where: { enabled: true, status: 'active' } },
      catalogEntry: { select: { authMethod: true, defaultTransportConfig: true } },
    } } },
  })
  if (!request || request.continuationRunId) return
  // A non-expired request waiting for a client has no runnable continuation.
  // Interactive callers still read its presenter and publish the current card.
  if (!realtime && request.status === 'needs_client' && request.expiresAt > new Date()) return
  // A connecting OAuth callback owns the result after it exchanges the code
  // and probes the stored credential. A sweep between probe and callback
  // settlement must not replace that exact result with a generic failure.
  const oauthCallbackPending = request.status === 'connecting'
    && request.mcpInstance?.catalogEntry.authMethod === 'oauth2'
  const state = AgentCardResumeStateSchema.extend({ wait: z.boolean() }).safeParse(request.resumeState)
  const expired = request.expiresAt <= new Date()
  let connected = !expired && request.mcpInstance?.lifecycleState === 'active'
    && ['awaiting_grant', 'ready'].includes(request.status)
  const teamId = state.success ? state.data.actorContext.tenant.teamId : null
  const source = state.success && !expired && teamId ? await prepareSavedActorAuthority(prisma, {
    organizationId: request.organizationId, teamId, userId: request.requestedByUserId,
    origin: state.data.actorContext,
  }, humanAuthority, reader, { fresh: true }) : null
  if (!expired && (!source || source.decision.status !== 'allowed' || !source.actorContext)) return
  const actor = source?.actorContext
  const consume = async (tx: Prisma.TransactionClient, resumeState: unknown): Promise<void> => {
    const currentState = AgentCardResumeStateSchema.extend({ wait: z.boolean() }).safeParse(resumeState)
    const current = currentState.success && source ? await source.consume(tx, currentState.data.actorContext) : null
    if (!current || current.status !== 'allowed') throw Object.assign(new Error('Your team access has changed.'),
      { statusCode: current?.status === 'unavailable' || current?.status === 'expired' ? 503 : 403,
        authorityStatus: current?.status === 'unavailable' || current?.status === 'expired' ? 'unavailable' : 'denied' })
  }
  if (!expired && actor && request.mcpInstance?.lifecycleState === 'error'
    && ['connecting', 'awaiting_grant'].includes(request.status) && !oauthCallbackPending) {
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM agent_app_connection_requests WHERE id = ${requestId}::uuid FOR UPDATE`
      const live = await tx.agentAppConnectionRequest.findUniqueOrThrow({ where: { id: requestId },
        include: { mcpInstance: { select: { lifecycleState: true } } } })
      if (live.connectAttemptRevision !== request.connectAttemptRevision || live.mcpInstanceId !== request.mcpInstanceId
        || live.mcpInstance?.lifecycleState !== 'error' || !['connecting', 'awaiting_grant'].includes(live.status)) return
      await consume(tx, live.resumeState)
      await tx.agentAppConnectionRequest.update({ where: { id: requestId },
        data: { status: 'failed', failureCode: 'CONNECTION_FAILED' } })
      request.status = 'failed'
      request.failureCode = 'CONNECTION_FAILED'
    })
  }
  const card = actor && !expired ? await getAppConnectionRequestPresenter(prisma, actor, requestId) : null
  if (state.success && !expired && !card) return
  const provider = firstPartyProviderOf(request.mcpInstance?.catalogEntry.defaultTransportConfig)
  if (provider !== 'xero') connected = connected && card?.status === 'ready'
  if (connected && provider === 'xero' && teamId && state.success && actor) {
    const presenterRead = await prepareAppConnectionPresenterRead(prisma, actor, requestId)
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`app-connect:${request.requestedByUserId}:${requestId}`}, 0))`
      await tx.$queryRaw`SELECT id FROM agent_app_connection_requests WHERE id = ${requestId}::uuid FOR UPDATE`
      const live = await tx.agentAppConnectionRequest.findUniqueOrThrow({ where: { id: requestId },
        include: { mcpInstance: { include: { toolRegistryEntries: true,
          catalogEntry: { select: { defaultTransportConfig: true } },
        } } },
      })
      if (live.expiresAt <= new Date() || !['awaiting_grant', 'ready'].includes(live.status)
        || live.mcpInstance?.lifecycleState !== 'active' || live.originRunId !== request.originRunId
        || live.mcpInstanceId !== request.mcpInstanceId
        || firstPartyProviderOf(live.mcpInstance.catalogEntry.defaultTransportConfig) !== provider) return
      await consume(tx, live.resumeState)
      const names = new Set(firstPartyToolDescriptors({ provider }).map((tool) => tool.name))
      const tools = live.mcpInstance.toolRegistryEntries.filter((tool) => {
        const metadata = tool.metadata as { firstParty?: { provider?: string; effect?: string } } | null
        const config = tool.transportConfig as { toolName?: string }
        return tool.enabled && tool.status === 'active' && metadata?.firstParty?.provider === provider
          && names.has(config.toolName ?? '')
          && (metadata.firstParty.effect === 'read' || metadata.firstParty.effect === 'draft')
      })
      if (tools.length !== names.size) {
        await tx.agentAppConnectionRequest.update({ where: { id: requestId },
          data: { status: 'failed', failureCode: 'CONNECTION_FAILED' } })
        return
      }
      await setAgentExplicitToolAccessEntries(tx, {
        agentId: live.agentId, actorUserId: live.requestedByUserId, actorTeamId: teamId, enabled: true,
        organizationId: live.organizationId, toolRegistryEntryIds: tools.map((tool) => tool.id),
      })
      const granted = await getAppConnectionRequestPresenter(
        tx as unknown as PrismaClient, actor, requestId,
        presenterRead,
      )
      if (granted?.status === 'ready') {
        await tx.agentAppConnectionRequest.update({ where: { id: requestId }, data: { status: 'ready' } })
      }
    })
  }
  if (realtime) await announceAppConnectionRequest(realtime, requestId)
  if (!state.success || !state.data.wait) return
  if (!connected && !expired && request.status !== 'failed') return
  if (expired && !realtime) return
  const presenterRead = connected && actor
    ? await prepareAppConnectionPresenterRead(prisma, actor, requestId) : undefined
  const admitNarrative = !expired && actor
    ? await prepareCheckpointEvidence(prisma, humanAuthority)(request.originRunId, actor) : undefined
  let ended: EndedCardRun | null = null
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`app-connect:${request.requestedByUserId}:${requestId}`}, 0))`
      const current = await tx.agentAppConnectionRequest.findUniqueOrThrow({ where: { id: requestId },
        include: { mcpInstance: { select: { lifecycleState: true, transportConfig: true } } },
      })
      if (current.originRunId !== request.originRunId || current.requestedByUserId !== request.requestedByUserId
        || current.continuationRunId || ['cancelled', 'superseded'].includes(current.status)) return
      if (current.expiresAt > new Date() && current.status !== 'failed'
        && !['awaiting_grant', 'ready'].includes(current.status)) return
      if (current.expiresAt <= new Date() && !realtime) return
      const currentCard = connected && actor
        ? await getAppConnectionRequestPresenter(tx as unknown as PrismaClient, actor, requestId, presenterRead) : null
      const stillConnected = connected && currentCard?.status === 'ready'
        && current.mcpInstance?.lifecycleState === 'active' && current.expiresAt > new Date()
        && ['awaiting_grant', 'ready'].includes(current.status)
      if (!stillConnected && current.status !== 'failed' && current.expiresAt > new Date()) return
      const run = await tx.run.findUnique({ where: { id: request.originRunId }, select: { status: true } })
      if (run?.status !== 'waiting_input') return
      if (current.expiresAt <= new Date() && !stillConnected) {
        await tx.agentAppConnectionRequest.update({ where: { id: requestId }, data: { status: 'expired', completedAt: new Date() } })
        ended = await endRunWaitingOnExpiredCard(tx, { id: requestId, organizationId: request.organizationId,
          spec: { title: 'Connect the app' }, waitRunId: request.originRunId })
        return
      }
      await consume(tx, current.resumeState)
      const detail = stillConnected ? `Connected to ${readFirstPartyTenant(current.mcpInstance?.transportConfig)?.name ?? 'the app'}.`
        : `Connection failed: ${current.failureCode ?? 'CONNECTION_FAILED'}.`
      const checkpoint = await tx.runCheckpoint.findUniqueOrThrow({ where: { runId: request.originRunId } })
      await tx.runCheckpoint.update({ where: { runId: request.originRunId }, data: {
        note: `${checkpoint.note}\nConnection result: ${JSON.stringify({ detail, appConnectionRequestId: requestId })}`,
      } })
      const continuation = await resumeSuspendedRun(tx, {
        admitNarrative,
        eventPayload: { appConnectionRequestId: requestId }, interactive: state.data.interactive,
        organizationId: request.organizationId, queueKeyPrefix: 'run:app-connect',
        resumeActorContext: actor!, resumedByUserId: request.requestedByUserId,
        runId: request.originRunId, suspendedStatus: 'waiting_input', triggerMessageId: state.data.messageId,
      })
      const claimed = await tx.agentAppConnectionRequest.updateMany({
        where: { id: requestId, continuationRunId: null, status: current.status },
        data: { continuationRunId: continuation.runId, status: stillConnected ? 'ready' : 'failed', completedAt: new Date() },
      })
      if (claimed.count !== 1) throw new ResumeRollback('already_resumed')
    })
  } catch (error) {
    if (!(error instanceof ResumeRollback)) throw error
  }
  if (realtime) await announceAppConnectionRequest(realtime, requestId)
  if (ended && realtime) {
    const completed = ended as EndedCardRun
    await drainPendingThreadMessagesBestEffort(prisma, {
      agentId: completed.agentId, threadId: completed.threadId,
      ...(completed.principalUserId ? { principalUserId: completed.principalUserId } : {}),
    })
    const thread = await prisma.thread.findUniqueOrThrow({ where: { id: request.threadId } })
    await announceEndedRun(realtime, { id: requestId, organizationId: request.organizationId,
      threadId: request.threadId, channelId: thread.channelId, messageId: request.messageId, status: 'expired' }, completed)
  }
}

export const sweepAppConnectionContinuations = async (
  prisma: PrismaClient, realtime?: CardSweepDeps, humanAuthority?: HumanAuthorityAdmission,
): Promise<void> => {
  let cursor: string | undefined
  let firstError: unknown
  do {
    const requests = await prisma.agentAppConnectionRequest.findMany({
      where: { continuationRunId: null, ...(cursor ? { id: { gt: cursor } } : {}), OR: [
        { resumeState: { not: Prisma.DbNull }, originRun: { status: 'waiting_input' } },
        { status: { in: ['connecting', 'awaiting_grant'] }, mcpInstance: { lifecycleState: 'active' } },
      ] }, select: { id: true }, orderBy: { id: 'asc' }, take: 200,
    })
    for (const request of requests) {
      try { await settleAppConnectionRequest(prisma, request.id, realtime, humanAuthority) }
      catch (error) { firstError ??= error }
    }
    cursor = requests.length === 200 ? requests[requests.length - 1]?.id : undefined
  } while (cursor)
  // Other requests recover even when one fails; retain the failure for the
  // sweep's existing diagnostics and retry rather than cancelling live work.
  if (firstError) throw firstError
}
