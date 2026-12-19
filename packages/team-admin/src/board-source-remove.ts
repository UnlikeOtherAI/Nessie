import { consumeBoardSourceResultAuthority, type BoardSourceResultAuthority } from './board-source-result-authority.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import { parseLinearBoardConfig } from '@nessie/schemas'

import { recordInboundItemEvents } from './board-source-apply-events.js'
import { lockTaskRows } from './task-hierarchy.js'
import { readLinearSourceAuthority } from './linear-source-authority.js'
import { canModifyProject } from './resource-authority.js'
import { applyTicketWorkAssignment } from './ticket-work-teardown.js'

class SourceRemovalChanged extends Error {}

/** Only the verified webhook processor calls this for explicit removals. */
export const removeInboundItems = async (
  prisma: PrismaClient,
  source: { id: string; organizationId: string; projectId: string; connectionId: string;
    sourceAuthority?: BoardSourceResultAuthority },
  externalIds: readonly string[],
): Promise<Set<string>> => {
  if (externalIds.length === 0) return new Set()
  const configured = await prisma.boardSource.findUnique({ where: { id: source.id },
    select: { linearBoardConfig: true } })
  const prepared = parseLinearBoardConfig(configured?.linearBoardConfig)
    ? await readLinearSourceAuthority(prisma, source.id, { originalAuthority: source.sourceAuthority }) : null
  const ids = [...new Set(externalIds)].sort()
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      return await prisma.$transaction(async tx => {
        // Creation and removal serialize the same external identities before task discovery.
        for (const id of ids) {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${source.id}), hashtext(${id}))`
        }
        const read = () => tx.taskExternalLink.findMany({ where: { sourceId: source.id,
          organizationId: source.organizationId, externalId: { in: ids } },
        select: { id: true, taskId: true, remoteStateId: true,
          task: { select: { projectId: true, parentTaskId: true } } }, orderBy: { taskId: 'asc' } })
        const snapshot = await read()
        await lockTaskRows(tx, snapshot.flatMap(row =>
          [row.taskId, ...(row.task.parentTaskId ? [row.task.parentTaskId] : [])]))
        const links = await read()
        const fingerprint = (rows: typeof links) => JSON.stringify(rows.map(row =>
          [row.taskId, row.task.projectId, row.task.parentTaskId]))
        if (fingerprint(snapshot) !== fingerprint(links)) throw new SourceRemovalChanged()
        const projects = [...new Set([source.projectId,
          ...links.flatMap(row => row.task.projectId ? [row.task.projectId] : [])])].sort()
        await tx.$queryRaw(Prisma.sql`
          SELECT id FROM projects WHERE id = ANY(${projects}::uuid[]) ORDER BY id FOR UPDATE
        `)
        await consumeBoardSourceResultAuthority(tx, source)
        const current = await tx.boardSource.findFirst({ where: { id: source.id,
          organizationId: source.organizationId, projectId: source.projectId, connectionId: source.connectionId },
        select: { healthState: true, linearBoardConfig: true, board: { select: { archivedAt: true } } } })
        const touched = new Set<string>()
        if (!current || current.healthState === 'paused' || current.board?.archivedAt) return touched
        if (parseLinearBoardConfig(current.linearBoardConfig)) {
          if (!prepared) throw new SourceRemovalChanged()
          const authority = await readLinearSourceAuthority(tx, source.id,
            { originalAuthority: prepared.originalAuthority, liveUserIds: new Set(prepared.liveUserIds) })
          for (const projectId of projects) {
            if (!await canModifyProject(tx, authority.viewer, projectId)) throw new Error('LINEAR_OWNER_ACCESS_REVOKED')
          }
        }
        for (const link of links) {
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
          await applyTicketWorkAssignment(tx, { taskId: link.taskId, assigneeAgentId: null, by: `source:${source.id}`,
            news: 'quiet' })
          await tx.taskBoardPlacement.deleteMany({ where: { taskId: link.taskId, sourceId: source.id } })
          await tx.taskExternalLink.update({ where: { id: link.id }, data: {
            remoteDeletedAt: next.archivedAt, localAgentAssignment: false,
            inboundFingerprint: null, outboundFingerprint: null,
          } })
          await recordInboundItemEvents(tx, {
            source: { ...source, projectId: link.task.projectId ?? source.projectId },
            taskId: link.taskId, boardId: previous.boardId, previous, next, remoteStateId: link.remoteStateId,
          })
          touched.add(link.taskId)
        }
        return touched
      }, { timeout: 30_000 })
    } catch (error) {
      if (!(error instanceof SourceRemovalChanged)) throw error
    }
  }
  throw new Error('LINEAR_SOURCE_CHANGED_RETRY')
}
