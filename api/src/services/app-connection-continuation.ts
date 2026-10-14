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
import { firstPartyProviderOf, firstPartyToolDescriptors, readFirstPartyTenant, setAgentExplicitToolAccessEntriesInTransaction } from '@nessie/mcp-manage'

/** The completion sweep also recovers a callback that won before the worker parked. */
export const settleAppConnectionRequest = async (
  prisma: PrismaClient, requestId: string, realtime?: CardSweepDeps,
): Promise<void> => {
  const request = await prisma.agentAppConnectionRequest.findUnique({ where: { id: requestId },
    include: { mcpInstance: { include: {
      toolRegistryEntries: { where: { enabled: true, status: 'active' } },
      catalogEntry: { select: { authMethod: true, defaultTransportConfig: true } },
    } } },
  })
  if (!request || request.continuationRunId) return
  // A connecting OAuth callback owns the result after it exchanges the code
  // and probes the stored credential. A sweep between probe and callback
  // settlement must not replace that exact result with a generic failure.
  const oauthCallbackPending = request.status === 'connecting'
    && request.mcpInstance?.catalogEntry.authMethod === 'oauth2'
  if (request.mcpInstance?.lifecycleState === 'error'
    && ['connecting', 'awaiting_grant'].includes(request.status) && !oauthCallbackPending) {
    await prisma.agentAppConnectionRequest.updateMany({ where: { id: requestId, status: { in: ['connecting', 'awaiting_grant'] } },
      data: { status: 'failed', failureCode: 'CONNECTION_FAILED' } })
    request.status = 'failed'
    request.failureCode = 'CONNECTION_FAILED'
  }
  const state = AgentCardResumeStateSchema.extend({ wait: z.boolean() }).safeParse(request.resumeState)
  const expired = request.expiresAt <= new Date()
  let connected = !expired && request.mcpInstance?.lifecycleState === 'active'
    && ['awaiting_grant', 'ready'].includes(request.status)
  const card = state.success && !expired
    ? await getAppConnectionRequestPresenter(prisma, state.data.actorContext, requestId) : null
  if (state.success && !expired && !card) return
  const xero = firstPartyProviderOf(request.mcpInstance?.catalogEntry.defaultTransportConfig) === 'xero'
  if (!xero) connected = connected && card?.status === 'ready'
  const teamId = state.success ? state.data.actorContext.tenant.teamId : null
  if (connected && xero && teamId && state.success) {
    const presenterRead = await prepareAppConnectionPresenterRead(prisma, state.data.actorContext, requestId)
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
        || firstPartyProviderOf(live.mcpInstance.catalogEntry.defaultTransportConfig) !== 'xero') return
      const names = new Set(firstPartyToolDescriptors('xero').map((tool) => tool.name))
      const tools = live.mcpInstance.toolRegistryEntries.filter((tool) => {
        const metadata = tool.metadata as { firstParty?: { provider?: string; effect?: string } } | null
        const config = tool.transportConfig as { toolName?: string }
        return tool.enabled && tool.status === 'active' && metadata?.firstParty?.provider === 'xero'
          && names.has(config.toolName ?? '')
          && (metadata.firstParty.effect === 'read' || metadata.firstParty.effect === 'draft')
      })
      if (tools.length !== names.size) {
        await tx.agentAppConnectionRequest.update({ where: { id: requestId },
          data: { status: 'failed', failureCode: 'CONNECTION_FAILED' } })
        return
      }
      await setAgentExplicitToolAccessEntriesInTransaction(tx, {
        agentId: live.agentId, actorUserId: live.requestedByUserId, actorTeamId: teamId, enabled: true,
        organizationId: live.organizationId, toolRegistryEntryIds: tools.map((tool) => tool.id),
      })
      const granted = await getAppConnectionRequestPresenter(
        tx as unknown as PrismaClient, state.data.actorContext, requestId,
        presenterRead,
      )
      if (granted?.status !== 'ready') throw new Error('App connection grants did not pass readiness verification')
      await tx.agentAppConnectionRequest.update({ where: { id: requestId }, data: { status: 'ready' } })
    })
  }
  if (realtime) await announceAppConnectionRequest(realtime, requestId)
  if (!state.success || !state.data.wait) return
  if (!connected && !expired && request.status !== 'failed') return
  if (expired && !realtime) return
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
      const stillConnected = connected && current.mcpInstance?.lifecycleState === 'active' && current.expiresAt > new Date()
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
      const detail = stillConnected ? `Connected to ${readFirstPartyTenant(current.mcpInstance?.transportConfig)?.name ?? 'the app'}.`
        : `Connection failed: ${current.failureCode ?? 'CONNECTION_FAILED'}.`
      const checkpoint = await tx.runCheckpoint.findUniqueOrThrow({ where: { runId: request.originRunId } })
      await tx.runCheckpoint.update({ where: { runId: request.originRunId }, data: {
        note: `${checkpoint.note}\nConnection result: ${JSON.stringify({ detail, appConnectionRequestId: requestId })}`,
      } })
      const continuation = await resumeSuspendedRun(tx, {
        eventPayload: { appConnectionRequestId: requestId }, interactive: state.data.interactive,
        organizationId: request.organizationId, queueKeyPrefix: 'run:app-connect',
        resumeActorContext: state.data.actorContext, resumedByUserId: request.requestedByUserId,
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
  prisma: PrismaClient, realtime?: CardSweepDeps,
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
      try { await settleAppConnectionRequest(prisma, request.id, realtime) }
      catch (error) { firstError ??= error }
    }
    cursor = requests.length === 200 ? requests[requests.length - 1]?.id : undefined
  } while (cursor)
  // Other requests recover even when one fails; retain the failure for the
  // sweep's existing diagnostics and retry rather than cancelling live work.
  if (firstError) throw firstError
}
