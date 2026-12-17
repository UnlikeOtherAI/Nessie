import { Prisma, type PrismaClient } from '@prisma/client'
import { closeTicketWorkSessionsInTransaction, endTicketWork, enqueueTicketWorkSweep } from '@nessie/executor-manage'
import { TICKET_WORK_LIVE_STATUSES } from '@nessie/schemas'
import { writeAuditEntryInTransaction } from '@nessie/db'

/**
 * Owner-only operational signal for the Members surface. This exposes a count
 * alone: the owner, prompt, configuration, and even the paused agents' ids
 * remain behind the private-agent visibility fence.
 */
export const countPausedPrivateAgents = async (
  prisma: PrismaClient,
  organizationId: string,
): Promise<number> =>
  prisma.agent.count({
    where: {
      organizationId,
      OR: [
        { ownerPrincipal: { uoaSub: null, organizationMembers: { some: {
          organizationId, deactivatedAt: { not: null },
        } } } },
        { triggers: { some: { status: 'paused', healthReason: 'private_agent_owner_deactivated' } } },
      ],
      parentAgentId: null,
      visibility: 'private',
    },
  })

type TransactionClient = Prisma.TransactionClient

/**
 * A private agent has no audience when its sole owner is deactivated. This is
 * intentionally unlike team-agent stewardship: only private triggers are
 * paused, and reactivation deliberately leaves them paused for an explicit
 * human re-enable.
 */
export const pausePrivateAgentsForDeactivatedOwner = async (
  tx: TransactionClient,
  input: {
    actorUserId: string
    organizationId: string
    requestId: string
    userId: string
  },
): Promise<void> => {
  const agents = await tx.agent.findMany({
    where: {
      organizationId: input.organizationId,
      ownerUserId: input.userId,
      visibility: 'private',
    },
    select: { id: true },
  })

  if (agents.length === 0) return

  const paused = await tx.agentTrigger.updateMany({
    where: {
      agentId: { in: agents.map((agent) => agent.id) },
      enabled: true,
    },
    data: {
      enabled: false,
      healthDetail: 'The private agent owner is no longer an active member.',
      healthReason: 'private_agent_owner_deactivated',
      healthRevision: { increment: 1 },
      nextRunAt: null,
      status: 'paused',
    },
  })

  const work = await tx.agentTicketWork.findMany({
    where: { agentId: { in: agents.map(agent => agent.id) }, organizationId: input.organizationId,
      status: { in: [...TICKET_WORK_LIVE_STATUSES] } },
    select: { id: true, taskId: true, triggerId: true, agentId: true,
      executorId: true, policyId: true, sessionIds: true },
    orderBy: { taskId: 'asc' },
  })
  for (const record of work) {
    await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "tasks" WHERE "id" = ${record.taskId}::uuid FOR NO KEY UPDATE`)
    await closeTicketWorkSessionsInTransaction(tx, [record], 'ticket_left_flow', input.actorUserId)
    // The owner is gone: a bulk teardown, and nobody is left to read news.
    await endTicketWork(tx, { work: record, status: 'cancelled', reason: 'left_flow', by: input.actorUserId,
      news: 'quiet' })
    await tx.run.updateMany({ where: { ticketWorkId: record.id,
      status: { in: ['pending', 'running', 'waiting_approval', 'waiting_input'] } },
      data: { cancelRequestedAt: new Date() } })
  }
  if (work.length) await enqueueTicketWorkSweep(tx)

  // Membership deactivation removes the private agent's only audience. There
  // is therefore no honest user_alert recipient: widening the notification to
  // an org owner would disclose the private agent. The audit row is the single
  // durable transition signal and records only aggregate counts.
  await writeAuditEntryInTransaction(tx, {
    action: 'agent.private.paused_owner_deactivated',
    actorId: input.actorUserId,
    actorType: 'user',
    channelId: null,
    ipAddress: null,
    metadata: {
      pausedPrivateAgentCount: agents.length,
      pausedTriggerCount: paused.count,
    },
    organizationId: input.organizationId,
    outcome: 'success',
    projectId: null,
    reason: 'private_agent_owner_deactivated',
    requestId: input.requestId,
    resourceId: input.userId,
    resourceType: 'organization_member',
    teamId: null,
    userAgent: null,
  })
}
