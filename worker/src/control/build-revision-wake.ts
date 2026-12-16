import { readTeamSectionPolicy, taskInTeamWhere } from '@nessie/db'
import { buildWakeKey, devAgentComputers } from '@nessie/executor-manage'
import {
  AuthorizedActionContextSchema, TicketChangedStoredConfigSchema, type BellaConnection, type BellaJob,
  type TicketTriggerDeliveryPayload,
} from '@nessie/schemas'
import { lockTicketForWork } from '@nessie/team-admin'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { WorkerSweepDeps } from '../worker-runtime-types.js'
import { lockTicketDeliveryTrigger } from './ticket-wake-lock.js'
import { createTicketWorkSeam } from './ticket-work.js'

type Binding = NonNullable<BellaConnection['revisions']>[number]

const currentWork = async (db: Prisma.TransactionClient, config: BellaConnection, binding: Binding,
  computerId: string) => {
  const agentId = binding.wakeAgentId
  const projectId = config.projects.find(p => p.builderellaId === binding.project)?.projectId
  if (!agentId || !projectId || !config.agentGrants.some(g => g.agentId === agentId
    && g.projectIds.includes(projectId) && g.principalIds.includes(binding.principalId))) return
  const writer = await db.devTicketWriter.findFirst({ where: {
    id: binding.writerId, teamId: config.teamId, projectId, agentId, taskId: binding.taskId,
    workId: binding.workId, generation: binding.generation, assignmentRevision: binding.assignmentRevision,
    prHead: binding.head, pendingTurn: null, releasedAt: null, withdrawnAt: null,
    intent: { path: ['repository', 'repositoryId'], equals: binding.repositoryId },
    task: { projectId, ...taskInTeamWhere(config.teamId), archivedAt: null,
      assignmentRevision: binding.assignmentRevision, startGeneration: binding.generation },
  }, select: { organizationId: true } })
  if (!writer) return
  const work = await db.agentTicketWork.findFirst({ where: {
    id: binding.workId, taskId: binding.taskId, projectId, agentId, ...writer, endedAt: null, status: 'active',
    agent: { teamId: config.teamId, deletedAt: null, visibility: 'team', agentKind: 'shared' },
    trigger: { is: { enabled: true, agentId, status: 'active', type: 'ticket_changed' } },
  }, select: { trigger: { select: { id: true, config: true, targetChannelId: true, launchRevision: true } } } })
  if (!work?.trigger || !(await readTeamSectionPolicy(db, config.teamId)).defaults.includes('dev')) return
  const actor = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'agent', actorId: agentId },
    tenant: { ...writer, teamId: config.teamId }, actionContext: { agentId, requestId: 'build-observation' },
  })
  const machines = await devAgentComputers(db, actor, agentId, [], 'team')
  if (![config.computerId, computerId].every(id => machines.some(machine => machine.id === id))) return
  const policy = TicketChangedStoredConfigSchema.safeParse(work.trigger.config)
  if (!policy.success) return
  return { ...work.trigger, config: policy.data, projectId, agentId, ...writer }
}

export const wakeForBuild = async (db: PrismaClient, config: BellaConnection, binding: Binding, job: BellaJob,
  admission?: WorkerSweepDeps['humanAuthorityAdmission']) => {
  const observation = buildWakeKey(config, binding, job)
  if (!observation || !binding.wakeAgentId) return
  const live = await currentWork(db, config, binding, observation.computerId)
  if (!live || await db.agentTriggerDelivery.count({
    where: { triggerId: live.id, dedupeKey: observation.dedupeKey },
  })) return
  const seam = createTicketWorkSeam(db, admission)
  const trigger = await seam.prepare?.({ trigger: live, workId: binding.workId }) ?? live
  if ('ownerPreparationError' in trigger && trigger.ownerPreparationError) throw trigger.ownerPreparationError
  await db.$transaction(async tx => {
    await lockTicketDeliveryTrigger(tx, live.id)
    await lockTicketForWork(tx, binding.taskId)
    const fresh = await currentWork(tx, config, binding, observation.computerId)
    if (fresh?.id !== live.id || fresh.launchRevision !== live.launchRevision) return
    const payload: TicketTriggerDeliveryPayload = { taskId: binding.taskId, workId: binding.workId,
      eventType: 'build_observed', wakeReason: 'build_observed', originKind: 'system', outcome: 'follow' }
    const [delivery] = await tx.agentTriggerDelivery.createManyAndReturn({ data: [{
      triggerId: live.id, source: 'follow', status: 'pending', payload, dedupeKey: observation.dedupeKey,
      launchRevision: live.launchRevision,
    }], skipDuplicates: true, select: { id: true } })
    if (!delivery) return
    const now = new Date()
    const result = await seam.wakeTicketWork(tx, {
      trigger, task: { id: binding.taskId, projectId: live.projectId }, workId: binding.workId,
      deliveryId: delivery.id, reason: 'build_observed', machineLess: false, resumes: false, untrusted: false,
      event: { id: delivery.id, kind: 'workflow', eventType: 'build_observed', createdAt: now, described: {
        summary: 'Ticket build evidence changed',
        text: 'Build evidence changed. Ask the authorised requester to review the linked build in Dev Work. '
          + 'This notice grants no build reads or control and supplies no check approval.',
      } },
    })
    if (result.outcome === 'refused') throw new Error('Ticket work changed during build notification')
    await tx.agentTriggerDelivery.update({ where: { id: delivery.id }, data: { status: 'delivered', deliveredAt: now } })
    await tx.agentTrigger.update({ where: { id: live.id }, data: { lastFiredAt: now } })
  })
}
