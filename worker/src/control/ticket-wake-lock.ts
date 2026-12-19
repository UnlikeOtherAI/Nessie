import type { Prisma } from '@prisma/client'
import { lockTicketWorkPoliciesInTransaction } from '@nessie/executor-manage'
import { lockGoal, lockTicketForWork } from '@nessie/team-admin'
import { StaleTriggerLaunchError } from '@nessie/db'
import { lockLiveTriggerAgent } from './trigger-fire-commit.js'
import { lockThreadRunSlot } from '../run/thread-serialization.js'

// The delivery audience stamp takes this lock on INSERT. Acquire it before
// any ticket or work lock, including a direct handoff between two rules.
export async function lockTicketDeliveryTrigger(tx: Prisma.TransactionClient, triggerId: string) {
  if (!await lockRetainedTicketTrigger(tx, triggerId)) {
    throw new StaleTriggerLaunchError('The trigger changed before this delivery could start.')
  }
}

// Settlement still has to retire a send or return if its rule disappeared.
// New launches use the strict variant above.
export async function lockRetainedTicketTrigger(tx: Prisma.TransactionClient, triggerId: string) {
  const rule = await tx.agentTrigger.findUnique({ where: { id: triggerId }, select: { agentId: true } })
  if (!rule?.agentId || !await lockLiveTriggerAgent(tx, rule.agentId)) return false
  const [held] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM agent_triggers
    WHERE id = ${triggerId}::uuid AND agent_id = ${rule.agentId}::uuid FOR NO KEY UPDATE`
  return Boolean(held)
}

/** Both pre-claims and actual wakes use the same order. Policy teardown
 * may lock the work without locking the ticket, so read status only after
 * acquiring the policy and work locks. All locks are transaction-scoped. */
export async function lockTicketWake(tx: Prisma.TransactionClient, id: string, taskId: string) {
  await lockTicketForWork(tx, taskId)
  await lockGoal(tx, { kind: 'ticket_work', id })
  const work = await tx.agentTicketWork.findFirst({ where: { id, taskId },
    select: { agentId: true, threadId: true, triggerId: true, policyId: true } })
  if (!work) return
  await lockThreadRunSlot(tx, work)
  await lockTicketWorkPoliciesInTransaction(tx, work)
  await tx.$queryRaw`SELECT id FROM agent_ticket_work WHERE id = ${id}::uuid FOR NO KEY UPDATE`
}
