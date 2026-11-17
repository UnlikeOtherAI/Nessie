import { Prisma, type PrismaClient } from '@prisma/client'
import { agentReadSqlWhere } from '@nessie/db'
import { stoppedAgentTriggersWhere, type AgentTriggerHolder } from '@nessie/team-admin'
import { buildAccessibleRunWhere } from './agent-read-primitives.js'
import type { DisclosureAgentVisibilityScope } from './agent-read-disclosure.js'

/** Counts preserve the exact failure-preview boundary without loading events. */
export type AgentPageAttentionFacts = { failedRuns: number; stoppedSchedules: number | null }

export const agentPageAttentionSql = (agentId: string,
  visibility: DisclosureAgentVisibilityScope, holder: AgentTriggerHolder | null) => {
  const failures = agentReadSqlWhere('Run', 'r', { agentId, status: 'failed',
    triggerDeliveryId: { not: null }, ...buildAccessibleRunWhere(visibility) })
  const stopped = holder ? agentReadSqlWhere('AgentTrigger', 't', stoppedAgentTriggersWhere(agentId, holder)) : null
  return Prisma.sql`
    WITH candidates AS (SELECT r.id FROM runs r WHERE ${failures} ORDER BY r.finished_at DESC LIMIT 20)
    SELECT (SELECT COUNT(*) FILTER (WHERE EXISTS (
      SELECT 1 FROM tasks t JOIN task_events e ON e.task_id = t.id
        WHERE t.run_id = c.id AND e.event_type = 'run.failed'))::integer FROM candidates c) AS "failedRuns",
      ${stopped ? Prisma.sql`(SELECT COUNT(*)::integer FROM agent_triggers t WHERE ${stopped})`
        : Prisma.sql`NULL::integer`} AS "stoppedSchedules"
  `
}

export const readAgentPageAttentionFacts = async (prisma: PrismaClient, agentId: string,
  visibility: DisclosureAgentVisibilityScope, holder: AgentTriggerHolder | null) =>
  (await prisma.$queryRaw<AgentPageAttentionFacts[]>(agentPageAttentionSql(agentId, visibility, holder)))[0]!
