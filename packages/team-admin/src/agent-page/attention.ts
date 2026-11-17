import type { PrismaClient } from '@prisma/client'
import { agentTriggerHolderWhere } from '../trigger-lifecycle.js'
import { liveTriggerWhere } from '../trigger-done.js'
import type { AgentTriggerHolder } from '../personal-assistant-triggers.js'

/** The About badge counts the same live triggers the Triggers tab lists. */
export const countStoppedAgentTriggers = (
  prisma: PrismaClient, agentId: string, holder: AgentTriggerHolder,
): Promise<number> => prisma.agentTrigger.count({ where: { AND: [
  agentTriggerHolderWhere(agentId, holder), liveTriggerWhere,
  { status: { in: ['error', 'needs_reauthorization'] } },
] } })
