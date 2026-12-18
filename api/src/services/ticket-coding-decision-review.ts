import type { ApprovalRequest, Prisma } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import { devThreadGrantees } from '@nessie/mcp-manage'
import { lockWriterFence, sameWriterFence, ticketWriterFence } from '@nessie/executor-manage'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { mayReviewTicketDecision } from '@nessie/team-admin'
import { z } from 'zod'

const reference = z.object({ sessionId: z.string().uuid(), itemId: z.string().uuid() })

/** The notice only acknowledges a pending decision. The person still acts in their own T3 session. */
export async function ticketCodingDecisionCurrent(tx: Prisma.TransactionClient, approval: ApprovalRequest,
  actor: AuthorizedActionContext, mode: 'lock' | 'read' = 'lock') {
  const parsed = reference.safeParse(approval.context)
  const teamId = selectedTeamIdOf(actor.tenant)
  if (!parsed.success || !teamId || approval.teamId !== teamId
    || approval.organizationId !== actor.tenant.organizationId
    || actor.actor.actorType !== 'user' || approval.requiredApproverUserId !== actor.actor.actorId) return false
  const { itemId, sessionId } = parsed.data
  const writer = await tx.devTicketWriter.findFirst({
    where: { id: sessionId, teamId, organizationId: approval.organizationId, taskId: approval.taskId ?? undefined,
      projectId: approval.projectId ?? undefined, withdrawnAt: null, releasedAt: null, source: 't3' },
  })
  if (!writer?.lastRunId) return false
  const fenced = mode === 'lock' ? await lockWriterFence(tx, writer)
    : sameWriterFence(writer, await ticketWriterFence(tx, writer.workId))
  if (!fenced) return false
  if (mode === 'lock') await tx.$queryRaw`SELECT id FROM dev_ticket_writers WHERE id = ${writer.id}::uuid FOR UPDATE`
  const current = await tx.devTicketWriter.findFirst({ where: { id: writer.id, lastRunId: writer.lastRunId,
    releasedAt: null, withdrawnAt: null } })
  if (!current) return false
  const scope = { writerId: writer.id, teamId, organizationId: writer.organizationId,
    workId: writer.workId, generation: writer.generation, projectId: writer.projectId }
  if (mode === 'lock') await tx.$queryRaw`SELECT id FROM dev_ticket_coordination WHERE id = ${itemId}::uuid FOR UPDATE`
  const item = await tx.devTicketCoordination.findFirst({ where: { ...scope, id: itemId, kind: 'question',
    runId: writer.lastRunId, status: 'human', verdict: { in: ['approval', 'secret', 'spend', 'scope', 'unknown'] } } })
  if (!item || !await tx.devTicketCoordination.count({ where: { ...scope, key: 'session', status: 'open' } })) return false
  const work = await tx.agentTicketWork.findFirst({ where: { id: writer.workId, status: 'active',
    endedAt: null, trigger: { enabled: true, status: 'active', agentId: writer.agentId } },
  select: { startedByUserId: true, task: { select: { ownerUserId: true } } } })
  const link = await tx.devThreadLink.findFirst({ where: { id: writer.id, threadId: writer.sessionId,
    teamId, organizationId: writer.organizationId, projectId: writer.projectId, taskId: writer.taskId,
  }, select: { environmentId: true } })
  if (!work || !link) return false
  const scopeDecision = item.verdict === 'scope'
  const env = await tx.devEnvironment.findFirst({ where: { id: link.environmentId, machineId: writer.machineId,
    teamId, organizationId: writer.organizationId }, select: { instanceId: true } })
  const intent = z.object({ instanceId: z.string().uuid() }).safeParse(current.intent)
  if (!env?.instanceId || !intent.success || env.instanceId !== intent.data.instanceId
    || !(await devThreadGrantees(tx, env.instanceId, writer.organizationId)).includes(writer.agentId)) {
    return false
  }
  const instance = !scopeDecision ? await tx.mcpServerInstance.findFirst({ where: {
    id: env.instanceId, organizationId: writer.organizationId, scopeType: 'user', lifecycleState: 'active',
  }, select: { installedBy: true } }) : null
  const owner = scopeDecision ? work.task.ownerUserId ?? work.startedByUserId : instance?.installedBy
  return owner === actor.actor.actorId && await mayReviewTicketDecision(tx, actor, writer.projectId, scopeDecision)
}
