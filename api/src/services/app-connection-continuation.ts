import { z } from 'zod'
import { endRunWaitingOnExpiredCard } from './agent-card-expiry.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import { AgentCardResumeStateSchema } from './agent-cards.js'
import { resumeSuspendedRun, ResumeRollback } from './run-resume-core.js'
import { readFirstPartyTenant, setAgentExplicitToolAccessEntries } from '@nessie/mcp-manage'

/** The completion sweep also recovers a callback that won before the worker parked. */
export const settleAppConnectionRequest = async (prisma: PrismaClient, requestId: string): Promise<void> => {
  const request = await prisma.agentAppConnectionRequest.findUnique({ where: { id: requestId },
    include: { agent: { select: { teamId: true } }, mcpInstance: { include: { toolRegistryEntries: { where: { enabled: true, status: 'active' } } } } } })
  if (!request || request.continuationRunId) return
  if (request.mcpInstance?.lifecycleState === 'error' && request.status === 'connecting') {
    await prisma.agentAppConnectionRequest.updateMany({ where: { id: requestId, status: 'connecting' },
      data: { status: 'failed', failureCode: 'CONNECTION_FAILED' } })
    request.status = 'failed'
    request.failureCode = 'CONNECTION_FAILED'
  }
  const state = AgentCardResumeStateSchema.extend({ wait: z.boolean() }).safeParse(request.resumeState)
  const expired = request.expiresAt <= new Date()
  const connected = !expired && request.mcpInstance?.lifecycleState === 'active'
    && ['connecting', 'awaiting_grant', 'ready'].includes(request.status)
  const teamId = state.success ? state.data.actorContext.tenant.teamId : null
  if (connected && teamId) {
    const tools = request.mcpInstance!.toolRegistryEntries
    if (tools.length) await setAgentExplicitToolAccessEntries(prisma, {
      agentId: request.agentId, actorUserId: request.requestedByUserId,
      actorTeamId: teamId, enabled: true,
      organizationId: request.organizationId, toolRegistryEntryIds: tools.map((tool) => tool.id),
    })
  }
  if (connected) await prisma.agentAppConnectionRequest.updateMany({ where: { id: requestId, status: { in: ['connecting', 'awaiting_grant'] } }, data: { status: 'ready' } })
  if (!state.success || !state.data.wait) return
  if (!connected && !expired && request.status !== 'failed') return
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`app-continuation:${requestId}`}, 0))`
      const current = await tx.agentAppConnectionRequest.findUniqueOrThrow({ where: { id: requestId } })
      if (current.continuationRunId) return
      const run = await tx.run.findUnique({ where: { id: request.originRunId }, select: { status: true } })
      if (run?.status !== 'waiting_input') return
      if (expired && !connected) {
        await tx.agentAppConnectionRequest.update({ where: { id: requestId }, data: { status: 'expired', completedAt: new Date() } })
        await endRunWaitingOnExpiredCard(tx, { id: requestId, organizationId: request.organizationId,
          spec: { title: 'Connect the app' }, waitRunId: request.originRunId })
        return
      }
      const detail = connected ? `Connected to ${readFirstPartyTenant(request.mcpInstance?.transportConfig)?.name ?? 'the app'}.`
        : `Connection failed: ${request.failureCode ?? 'CONNECTION_FAILED'}.`
      // Server-written context; no token or own-client secret can enter this line.
      await tx.message.create({ data: { threadId: request.threadId,
        role: 'system', content: detail, metadata: { appConnectionRequestId: requestId } } })
      const continuation = await resumeSuspendedRun(tx, {
        eventPayload: { appConnectionRequestId: requestId }, interactive: state.data.interactive,
        organizationId: request.organizationId, queueKeyPrefix: 'run:app-connect',
        resumeActorContext: state.data.actorContext, resumedByUserId: request.requestedByUserId,
        runId: request.originRunId, suspendedStatus: 'waiting_input', triggerMessageId: state.data.messageId,
      })
      const claimed = await tx.agentAppConnectionRequest.updateMany({
        where: { id: requestId, continuationRunId: null },
        data: { continuationRunId: continuation.runId, status: connected ? 'ready' : 'failed', completedAt: new Date() },
      })
      if (claimed.count !== 1) throw new ResumeRollback('already_resumed')
    })
  } catch (error) {
    if (!(error instanceof ResumeRollback)) throw error
  }
}

export const sweepAppConnectionContinuations = async (prisma: PrismaClient): Promise<void> => {
  const requests = await prisma.agentAppConnectionRequest.findMany({
    where: { continuationRunId: null, OR: [
      { resumeState: { not: Prisma.DbNull }, originRun: { status: 'waiting_input' } },
      { status: { in: ['connecting', 'awaiting_grant'] }, mcpInstance: { lifecycleState: 'active' } },
    ] }, select: { id: true }, take: 200,
  })
  for (const request of requests) await settleAppConnectionRequest(prisma, request.id)
}
