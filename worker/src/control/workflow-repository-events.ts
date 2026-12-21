import type { PrismaClient } from '@prisma/client'
import { channelInTeamWhere } from '@nessie/db'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { readRepositorySource, repositoryVerified, WorkflowRepositoryEventSchema } from '@nessie/schemas'
import { resolveTaskHomeBoard } from '@nessie/team-admin'
import { deliverAuthorizedSignal } from './workflow-ticket-events.js'

/** The signed event is a wake-up, never a successful check. A repository can
 * have several outstanding PRs, so resolve a ticket only from its exact PR. */
export async function dispatchRepositoryWorkflow(
  db: PrismaClient, input: unknown, admission?: HumanAuthorityAdmission
) {
  const event = WorkflowRepositoryEventSchema.parse(input)
  const receipt = await db.agentTriggerDelivery.findFirst({
    where: { id: event.deliveryId, triggerId: event.triggerId, payload: { path: ['fingerprint'], equals: event.fingerprint } },
    select: { launchRevision: true, createdAt: true, trigger: { select: {
      launchRevision: true, enabled: true, status: true, retiredAt: true, config: true, scopeProjectId: true,
      agentId: true, targetChannelId: true, managedSourceKey: true,
    } } },
  })
  const trigger = receipt?.trigger
  if (!receipt || !trigger?.enabled || trigger.retiredAt || trigger.status !== 'active' || !trigger.managedSourceKey?.startsWith('repository:') ||
    trigger.launchRevision !== receipt?.launchRevision || !trigger.agentId || !trigger.targetChannelId) return
  const source = readRepositorySource(trigger.config)
  if (!source || source.testing || source.generation !== event.generation || !repositoryVerified(source)
    || source.projectId !== trigger.scopeProjectId) return
  const { teamId, projectId } = source
  const channel = await db.channel.findFirst({ where: {
    id: trigger.targetChannelId, projectId, AND: [channelInTeamWhere(teamId, null)], archivedAt: null, deletedAt: null,
    project: { deletedAt: null, archivedAt: null },
    agentBindings: { some: { agentId: trigger.agentId, agent: { deletedAt: null } } },
  }, select: { organizationId: true } })
  if (!channel) return
  const { organizationId } = channel
  const repository = source.host + '/' + source.repositoryId
  const writers = await db.devTicketWriter.findMany({
    where: { teamId, projectId, organizationId, canonicalRepository: repository, releasedAt: null, withdrawnAt: null,
      ...(event.number ? { prNumber: event.number } : { prHead: event.headSha, prNumber: { not: null } }) },
    select: { taskId: true, prNumber: true, prHead: true }, take: 2,
  })
  if (writers.length > 1) return
  const linked = writers[0]
  const number = linked?.prNumber ?? event.number ?? (source.head === event.headSha ? source.pr : undefined)
  const ticketId = linked?.taskId ?? (number === source.pr ? source.ticketId : undefined)
  if (!ticketId || !number || (event.action === 'checks_completed' && event.headSha !== (linked?.prHead ?? source.head))) return
  const ticket = await db.task.findFirst({ where: { id: ticketId, organizationId, projectId, archivedAt: null },
    select: { id: true, projectId: true, boardId: true, organizationId: true, typeId: true,
      labels: { select: { labelId: true } } } })
  if (!ticket) return
  const board = await resolveTaskHomeBoard(db, ticket)
  return deliverAuthorizedSignal(db, organizationId, teamId, {
    deliveryId: event.fingerprint, occurredAt: receipt.createdAt, headSha: event.headSha,
    trigger: { kind: 'pr_event', action: event.action },
    facts: { projectId, repository, ticketId, boardId: board?.id, ticketType: ticket.typeId ?? undefined,
      labels: ticket.labels.map(l => l.labelId) },
    payload: { number, repository, provider: source.provider },
  }, admission)
}
