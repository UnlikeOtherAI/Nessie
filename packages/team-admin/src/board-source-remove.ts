import type { PrismaClient } from '@prisma/client'

import { recordInboundItemEvents } from './board-source-apply-events.js'
import { lockTicketForWork } from './ticket-work-lock.js'
import { applyTicketWorkAssignment } from './ticket-work-teardown.js'

/** Only the verified webhook processor calls this for explicit removals. */
export const removeInboundItems = async (
  prisma: PrismaClient,
  source: { id: string; organizationId: string; projectId: string; connectionId: string },
  externalIds: readonly string[],
): Promise<Set<string>> => {
  if (externalIds.length === 0) return new Set()
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM projects WHERE id = ${source.projectId}::uuid FOR UPDATE`
    const current = await tx.boardSource.findFirst({
      where: { id: source.id, organizationId: source.organizationId,
        projectId: source.projectId, connectionId: source.connectionId },
      select: { healthState: true, board: { select: { archivedAt: true } } },
    })
    const touched = new Set<string>()
    if (!current || current.healthState === 'paused' || current.board?.archivedAt) return touched
    const links = await tx.taskExternalLink.findMany({
      where: { sourceId: source.id, organizationId: source.organizationId, externalId: { in: [...externalIds] } },
      select: { id: true, taskId: true, remoteStateId: true },
      orderBy: { taskId: 'asc' },
    })
    for (const link of links) {
      await lockTicketForWork(tx, link.taskId)
      const liveLink = await tx.taskExternalLink.findUnique({
        where: { id: link.id }, select: { remoteDeletedAt: true },
      })
      if (!liveLink || liveLink.remoteDeletedAt) continue
      const previous = await tx.task.findUniqueOrThrow({
        where: { id: link.taskId },
        select: { status: true, archivedAt: true, assigneeUserId: true,
          assigneeAgentId: true, detail: true, boardId: true },
      })
      const next = { ...previous, status: 'cancelled' as const, archivedAt: new Date(), assigneeAgentId: null }
      await tx.task.update({ where: { id: link.taskId }, data: {
        status: next.status, archivedAt: next.archivedAt, assigneeAgentId: null,
      } })
      await applyTicketWorkAssignment(tx, { taskId: link.taskId, assigneeAgentId: null, by: `source:${source.id}` })
      await tx.taskExternalLink.update({ where: { id: link.id }, data: {
        remoteDeletedAt: next.archivedAt, localAgentAssignment: false,
        inboundFingerprint: null, outboundFingerprint: null,
      } })
      await recordInboundItemEvents(tx, {
        source, taskId: link.taskId, boardId: previous.boardId, previous, next, remoteStateId: link.remoteStateId,
      })
      touched.add(link.taskId)
    }
    return touched
  })
}
