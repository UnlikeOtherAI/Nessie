import type { PrismaClient } from '@prisma/client'
import {
  enforceTicketWorkLimitsInTransaction,
  executorCodingSessionOwnerKey,
  executorHeartbeatCutoff,
  lockTicketWorkPoliciesInTransaction,
  reportedExecutorCodingSessions,
} from '@nessie/executor-manage'
import { resolveLiveEntitlementDecision, type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import {
  TICKET_WORK_LIVE_STATUSES,
  ticketWorkCodingSessionContext,
} from '@nessie/schemas'
import { TeamScopeError } from '@nessie/db'
import { lockTicketForWork } from '@nessie/team-admin'

import { dequeueTicketWork } from './ticket-work-dequeue.js'
import { holdTicketWorkBeforeWake } from './ticket-work-machine.js'
import { requeueWorkStrandedOffline, resumeWorkWhoseMachineIsBack } from './ticket-work-machine-return.js'
import { lockThreadRunSlot } from '../run/thread-serialization.js'

/**
 * Each admitted continuation reconciles its one policy or work record. Configured
 * authority remains the author captured at confirmation. A revoked author stops
 * execution; only AUTH's exact-source denial lifecycle may retire that policy.
 * Work checks its original machine, budget, return and dequeue conditions under
 * its own receipt. Candidate ordering is the fixed broker's structural work.
 */

type SweepDeps = { entitlements?: ResolveLiveEntitlementsDeps; now: Date; workId?: string; policyId?: string }

const PAGE = 50

/** A configured receipt cannot replace its author or retire work after authority was revoked. */
export const verifyStandingPolicyAuthor = async (prisma: PrismaClient, deps: SweepDeps): Promise<number> => {
  const policies = await prisma.executorStandingPolicy.findMany({
    where: { status: { in: ['preparing', 'live', 'suspended'] }, ...(deps.policyId ? { id: deps.policyId } : {}) },
    select: { authorUserId: true, organizationId: true },
    orderBy: { createdAt: 'asc' },
  })
  for (const policy of policies) {
    const decision = await resolveLiveEntitlementDecision(prisma, {
      allowStoredIdentity: false, organizationId: policy.organizationId, userId: policy.authorUserId,
    }, deps.entitlements)
    if (decision.status !== 'allowed') {
      throw new TeamScopeError('The original policy author is unavailable; exact-source retirement requires AUTH proof.')
    }
  }
  // The fixed AUTH REVOKED_TICKET_POLICY lifecycle owns retirement following canonical denial.
  return 0
}

/**
 * Every `active` record whose machine is not heard from (offline, or no
 * heartbeat inside the freshness window) waits for it, under the locks every
 * wake takes in the one order: its ticket, its thread's run slot, its policy
 * rows shared, then the record (`holdTicketWorkBeforeWake`, which also stops one over a limit).
 */
export const pauseWorkOnSilentMachines = async (prisma: PrismaClient, deps: SweepDeps): Promise<number> => {
  const cutoff = executorHeartbeatCutoff(deps.now)
  const silent = await prisma.agentTicketWork.findMany({
    where: {
      ...(deps.workId ? { id: deps.workId } : {}),
      executorId: { not: null },
      policyId: { not: null },
      status: 'active',
      executor: { OR: [{ status: { not: 'online' } }, { lastSeenAt: null }, { lastSeenAt: { lt: cutoff } }] },
    },
    select: { agentId: true, id: true, policyId: true, taskId: true, threadId: true, triggerId: true },
    take: PAGE,
  })
  let paused = 0
  for (const record of silent) {
    const held = await prisma.$transaction(async (tx) => {
      await lockTicketForWork(tx, record.taskId)
      await lockThreadRunSlot(tx, { agentId: record.agentId, threadId: record.threadId })
      await lockTicketWorkPoliciesInTransaction(tx, { policyId: record.policyId, triggerId: record.triggerId })
      return holdTicketWorkBeforeWake(tx, { now: deps.now, work: record })
    })
    if (held === 'machine_offline') paused += 1
  }
  return paused
}

/** Fail every live record under a policy that is over one of its limits, a page at a time. */
export const enforceLimitsOnLiveWork = async (prisma: PrismaClient, deps: SweepDeps): Promise<number> => {
  let ended = 0
  for (let after: string | null = null; ;) {
    const page: Array<{ id: string }> = await prisma.agentTicketWork.findMany({
      where: {
        ...(deps.workId ? { id: deps.workId } : {}),
        policyId: { not: null },
        status: { in: [...TICKET_WORK_LIVE_STATUSES] },
        ...(after ? { id: { gt: after } } : {}),
      },
      orderBy: { id: 'asc' },
      take: PAGE,
      select: { id: true },
    })
    if (page.length === 0) break
    ended += (await prisma.$transaction((tx) => enforceTicketWorkLimitsInTransaction(tx, {
      now: deps.now, where: { id: { in: page.map((row) => row.id) } },
    }))).length
    if (deps.workId || page.length < PAGE) break
    after = page[page.length - 1]!.id
  }
  return ended
}

/**
 * Whether any of the ticket's own coding sessions is mid-turn, as its machine
 * last reported — and only while the machine is heard from: a report from a
 * machine that went silent says nothing about now, and would hold the quiet
 * wake back for good. A quiet wake would only interrupt the work it waits for.
 */
export const ticketSessionWorking = (record: {
  agentId: string
  executor: { lastSeenAt: Date | null; localMcp: unknown; status: string } | null
  executorId: string | null
  policy: { authorUserId: string } | null
  policyId: string | null
  taskId: string
}, now: Date): boolean => {
  if (!record.executorId || !record.policyId || !record.policy || !record.executor) return false
  if (record.executor.status !== 'online' || !record.executor.lastSeenAt
    || record.executor.lastSeenAt < executorHeartbeatCutoff(now)) return false
  const ownerKey = executorCodingSessionOwnerKey(record.executorId, {
    actorUserId: record.policy.authorUserId,
    agentId: record.agentId,
    contextId: ticketWorkCodingSessionContext(record.policyId, record.taskId),
  })
  return reportedExecutorCodingSessions(record.executor.localMcp)
    .some((session) => session.ownerKey === ownerKey && session.status === 'working')
}

/** A single admitted record retains the same checks across machine lifecycle changes. */
export const sweepStandingMachineAccess = async (
  prisma: PrismaClient,
  deps: SweepDeps & { machinesOnly?: boolean },
): Promise<void> => {
  const steps: Array<[string, () => Promise<unknown>]> = [
    ...(deps.machinesOnly ? [] : [
      ...(deps.workId ? [] : [['authors', () => verifyStandingPolicyAuthor(prisma, deps)]] as Array<[string, () => Promise<unknown>]>),
      ['silent machines', () => pauseWorkOnSilentMachines(prisma, deps)],
      ['limits', () => enforceLimitsOnLiveWork(prisma, deps)],
    ] as Array<[string, () => Promise<unknown>]>),
    ['back online', () => resumeWorkWhoseMachineIsBack(prisma, deps)],
    ['stranded', () => requeueWorkStrandedOffline(prisma, deps)],
    ['dequeue', () => dequeueTicketWork(prisma, deps)],
  ]
  for (const [step, run] of steps) {
    await run().catch((error: unknown) => {
      console.error('[worker.ticket-work-sweep] machine step failed', JSON.stringify({ step }), error)
    })
  }
}
