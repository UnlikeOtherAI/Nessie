import type { Prisma, PrismaClient } from '@prisma/client'
import { agentTriggerHolderWhere } from '../trigger-lifecycle.js'
import type { AgentTriggerHolder } from '../personal-assistant-triggers.js'

/** The About badge counts the same live triggers the Triggers tab lists. */
// Both stopped statuses are explicit liveTriggerWhere arms, so no JSON schedule
// predicate is needed to distinguish a stopped schedule from a completed one.
export const stoppedAgentTriggersWhere = (
  agentId: string, holder: AgentTriggerHolder,
): Prisma.AgentTriggerWhereInput => ({ AND: [
  agentTriggerHolderWhere(agentId, holder), { status: { in: ['error', 'needs_reauthorization'] } },
] })

export const countStoppedAgentTriggers = (
  prisma: PrismaClient, agentId: string, holder: AgentTriggerHolder,
): Promise<number> => prisma.agentTrigger.count({ where: stoppedAgentTriggersWhere(agentId, holder) })
