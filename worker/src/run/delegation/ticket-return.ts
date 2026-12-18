import type { AgentDelegation, PrismaClient } from '@prisma/client'
import { ticketWriterFence } from '@nessie/executor-manage'
import { AuthorizedActionContextSchema, type TicketTriggerDeliveryPayload } from '@nessie/schemas'
import { lockRetainedTicketTrigger, lockTicketWake } from '../../control/ticket-wake-lock.js'
import { queueTicketWorkRun } from '../../control/ticket-work-run.js'
import { revalidateCompletedDelegationResult } from './dispatch.js'
import { assertDelegationLineageReadable, delegationLineage, lockDelegationJob, prepareDelegationViewer } from './records.js'
import { delegationAccessDenied, type DelegationAuthorityDeps } from './specialist-authority.js'

/** Standing ticket work resumes through its own trigger. Specialist results stay in their original records. */
export async function returnTicketSpecialists(prisma: PrismaClient, source: AgentDelegation,
  candidates: AgentDelegation[], deps: DelegationAuthorityDeps) {
  if (!candidates.some(item => item.kind === 'specialist')) return null
  const parent = await prisma.run.findUnique({ where: { id: source.parentRunId }, select: {
    ticketWorkId: true, threadId: true, agentId: true, status: true, cancelRequestedAt: true,
  } })
  if (!parent?.ticketWorkId) return null
  const items = await prisma.devTicketCoordination.findMany({ where: { workId: parent.ticketWorkId,
    organizationId: source.organizationId, kind: 'specialist', delegationId: { in: candidates.map(item => item.id) },
  }, select: { delegationId: true, writerId: true } })
  if (!items.length) return null
  const ids = new Set(items.map(item => item.delegationId!))
  const coordinated = candidates.filter(item => ids.has(item.id))
  if (!['completed', 'failed', 'cancelled'].includes(parent.status)) return ids
  const work = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: parent.ticketWorkId },
    select: { id: true, triggerId: true, taskId: true, projectId: true, threadId: true } })
  const available = new Map<string, DelegationAuthorityDeps>()
  for (const record of coordinated) {
    if (record.status !== 'completed') continue
    try {
      const prepared = await revalidateCompletedDelegationResult(prisma, record, deps)
      const sourceActor = await prepareDelegationViewer({
        actorContext: AuthorizedActionContextSchema.parse(record.actorContext),
        humanAuthorityAdmission: deps.humanAuthority,
      })
      const authority = { ...deps, prepared, sourceActor }
      await assertDelegationLineageReadable(prisma, record, delegationLineage(record, true), authority)
      available.set(record.id, authority)
    } catch (error) {
      if (!delegationAccessDenied(error)) throw error
    }
  }

  const triggerId = work.triggerId
  return prisma.$transaction(async tx => {
    const retainedRule = triggerId && await lockRetainedTicketTrigger(tx, triggerId)
    await lockTicketWake(tx, work.id, work.taskId)
    await lockDelegationJob(tx, source.rootRunId)
    const pending = await tx.agentDelegation.findMany({ where: { id: { in: [...ids] }, deliveredAt: null } })
    if (!pending.length) return ids
    const finish = async () => {
      await tx.agentDelegation.updateMany({ where: { id: { in: pending.map(item => item.id) }, deliveredAt: null },
        data: { deliveredAt: new Date() } })
      return ids
    }
    if (!triggerId || !retainedRule) return finish()
    const retained = await tx.agentTicketWork.findFirst({ where: { id: work.id, endedAt: null,
      status: { in: ['parked', 'waiting_machine', 'queued'] }, agentId: source.coordinatorAgentId,
      trigger: { enabled: true, status: 'active' } },
    select: { task: { select: { startGeneration: true, assignmentRevision: true } } } })
    if (retained && await tx.devTicketCoordination.count({ where: { workId: work.id, kind: 'session', status: 'open',
      writerId: { in: items.map(item => item.writerId) }, generation: retained.task.startGeneration,
      writer: { assignmentRevision: retained.task.assignmentRevision, releasedAt: null, withdrawnAt: null },
    } })) return ids
    const fence = await ticketWriterFence(tx, work.id)
    const trigger = await tx.agentTrigger.findFirst({ where: { id: triggerId, agentId: parent.agentId,
      enabled: true, status: 'active', type: 'ticket_changed' } })
    if (parent.cancelRequestedAt || parent.status === 'cancelled' || !fence || !trigger
      || parent.threadId !== source.returnThreadId || parent.threadId !== work.threadId
      || fence.organizationId !== source.organizationId || fence.agentId !== source.coordinatorAgentId) return finish()
    const session = await tx.devTicketCoordination.findFirst({ where: { workId: work.id, kind: 'session', status: 'open',
      writerId: { in: items.map(item => item.writerId) }, teamId: fence.teamId, generation: fence.generation,
      writer: { assignmentRevision: fence.assignmentRevision, withdrawnAt: null, releasedAt: null },
    } })
    if (!session) return finish()
    let shouldWake = false
    for (const record of pending) {
      if (record.status !== 'completed') {
        shouldWake = true
        continue
      }
      const authority = available.get(record.id)
      if (!authority) continue
      try {
        await revalidateCompletedDelegationResult(tx as PrismaClient, record, authority)
        await assertDelegationLineageReadable(tx as PrismaClient, record, delegationLineage(record, true), authority)
        shouldWake = true
      } catch (error) {
        if (!delegationAccessDenied(error)) throw error
      }
    }
    if (!shouldWake) return finish()
    const payload: TicketTriggerDeliveryPayload = { eventType: 't3_request', devThreadLinkId: session.writerId,
      taskId: work.taskId, workId: work.id, wakeReason: 't3_request', originKind: 'system', outcome: 'follow' }
    const [delivery] = await tx.agentTriggerDelivery.createManyAndReturn({ skipDuplicates: true, data: {
      triggerId: trigger.id, source: 'session', payload, launchRevision: trigger.launchRevision,
      dedupeKey: 'specialist-return:' + session.writerId + ':' + source.parentRunId,
    }, select: { id: true } })
    if (!delivery) return finish()
    const now = new Date()
    const result = await queueTicketWorkRun(tx, { work, trigger: { ...trigger,
      agentId: fence.agentId, organizationId: fence.organizationId }, deliveryId: delivery.id,
    event: { reason: 't3_request', at: now.toISOString(), summary: 'Ticket specialists finished',
      text: 'Review the specialist results for session ' + session.writerId + ' with dev_thread_coordinate.' } })
    if (result.kind === 'suppressed') throw new Error('Ticket work is suspended')
    await tx.agentTriggerDelivery.update({ where: { id: delivery.id }, data: { status: 'delivered', deliveredAt: now } })
    await tx.agentTrigger.update({ where: { id: trigger.id }, data: { lastFiredAt: now } })
    return finish()
  })
}
