import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, ProjectDashboardActionItem } from '@nessie/schemas'
import { readStalledTickets } from '@nessie/team-admin'

import { filterReadableRunDerivedIds } from './run-derived-read.js'

/** Overview shows the ones standing longest; `ticket_list` gives an agent all of them. */
const SHOWN = 6

/**
 * The tickets In progress that are not moving, as rows of Overview's "Needs
 * your action" (docs/standards/ticket-stalls.md). A ticket waiting for a
 * computer already has its own row there.
 */
export const readStalledTicketActions = async (
  prisma: PrismaClient,
  input: { actorContext: AuthorizedActionContext; organizationId: string; projectId: string },
): Promise<ProjectDashboardActionItem[]> => {
  const { actorContext, organizationId, projectId } = input
  const stalls = (await readStalledTickets(prisma, { organizationId, projectId }))
    .filter((stall) => stall.reason !== 'waiting_machine')
  const runIds = [...new Set(stalls.flatMap((stall) => (stall.runId ? [stall.runId] : [])))]
  const readable = runIds.length === 0 ? new Set<string>() : await filterReadableRunDerivedIds(prisma, {
    organizationId, runIds, sourceActor: actorContext,
    uoaIdentity: actorContext.actionContext.uoaIdentity, userId: actorContext.actor.actorId,
  })
  return stalls
    .filter((stall) => !stall.runId || readable.has(stall.runId))
    .slice(0, SHOWN)
    .map((stall) => ({
      href: `/projects/${projectId}/board?task=${encodeURIComponent(stall.taskId)}`,
      id: `stuck:${stall.taskId}`,
      kind: 'stuck_ticket' as const,
      reason: stall.reason,
      since: stall.since.toISOString(),
      title: (stall.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 160) || 'Ticket',
      tone: 'attention' as const,
    }))
}

/** One row per ticket: an approval or an offline computer already says why that ticket waits. */
export const withStalledTickets = (
  items: readonly ProjectDashboardActionItem[], stalled: readonly ProjectDashboardActionItem[],
): ProjectDashboardActionItem[] => {
  const shown = new Set(items.map((item) => item.href))
  return [...items, ...stalled.filter((item) => !shown.has(item.href))].slice(0, 12)
}
