import type { PrismaClient } from '@prisma/client'
import { boardColumnDisplayName, type ActivityRef } from '@nessie/schemas'

import { listAccessibleProjectIds, type ProjectViewer } from './project-structure.js'
import { personReadableTaskWhere } from './task-access.js'
import { readTicketActorDisplay, type TicketActorDisplay, type TicketPersonNames } from './ticket-actor-display.js'
import type { HistoryLink } from './ticket-history-events.js'

/**
 * A thing a history page named, as the reader may see it now. `projectId` is
 * the project its name belongs to, for the sink of a run that reads it; null
 * for a file on a projectless ticket.
 */
export type HistoryThing = {
  /** What the page shows for it: its id and its name as this reader may read it. */
  ref: Extract<ActivityRef, { id: string }>
  projectId: string | null
}

/**
 * What the names a ticket's history uses resolve to for one reader, read now
 * (docs/standards/history-reads.md). Each is asked through the rule its own
 * surface asks: a column, a label or a type through its board's project, an
 * epic through the ticket predicate, a file or a comment through the ticket,
 * an agent through the ticket actor display, a person through their row. What
 * these do not hold is gone or is not this reader's to see, and the reader
 * never tells the two apart.
 */
export type ResolvedTicketHistoryLinks = {
  things: Map<string, HistoryThing>
  /** Comments still on the ticket. */
  comments: Set<string>
  /** People whose row still exists. */
  users: Set<string>
  /** Every agent the page named, links and authors alike, as this reader may see it. */
  agents: ReadonlyMap<string, TicketActorDisplay>
}

export const resolveTicketHistoryLinks = async (
  prisma: PrismaClient,
  viewer: ProjectViewer,
  taskId: string,
  links: readonly HistoryLink[],
  /** Every agent the page names, so authors and links share one read. */
  agentIds: readonly string[],
  /** The ticket's own project: where its files belong. */
  taskProjectId: string | null,
  options: { personNames?: TicketPersonNames } = {},
): Promise<ResolvedTicketHistoryLinks> => {
  const idsOf = (kind: HistoryLink['kind']): string[] => [...new Set(links.flatMap((link) => {
    if (link.kind !== kind) return []
    return [link.kind === 'user' ? link.userId : link.kind === 'agent' ? link.agentId : link.id]
  }))]
  const columns = idsOf('column')
  const labels = idsOf('label')
  const types = idsOf('type')
  const epics = idsOf('epic')
  const files = idsOf('file')
  const comments = idsOf('comment')
  const users = idsOf('user')
  const agents = [...new Set(agentIds)]
  const [
    readable, columnRows, labelRows, typeRows, epicRows, fileRows, commentRows, userRows, agentRows,
  ] = await Promise.all([
    columns.length + labels.length + types.length ? listAccessibleProjectIds(prisma, viewer) : [],
    columns.length ? prisma.boardColumn.findMany({
      where: { id: { in: columns } },
      select: { iconEmoji: true, id: true, name: true, board: { select: { projectId: true } } },
    }) : [],
    labels.length ? prisma.taskLabel.findMany({
      where: { id: { in: labels } }, select: { id: true, name: true, projectId: true },
    }) : [],
    types.length ? prisma.taskType.findMany({
      where: { id: { in: types } }, select: { id: true, name: true, projectId: true },
    }) : [],
    epics.length ? prisma.task.findMany({
      where: { id: { in: epics }, ...await personReadableTaskWhere(prisma, viewer) },
      select: { id: true, projectId: true, title: true },
    }) : [],
    files.length ? prisma.attachment.findMany({
      where: { id: { in: files }, taskId }, select: { filename: true, id: true },
    }) : [],
    comments.length ? prisma.taskComment.findMany({
      where: { id: { in: comments }, taskId }, select: { id: true },
    }) : [],
    users.length ? prisma.user.findMany({ where: { id: { in: users } }, select: { id: true } }) : [],
    agents.length ? readTicketActorDisplay(prisma, { organizationId: viewer.organizationId, teamId: viewer.teamId,
      viewerUserId: viewer.userId, agentIds: agents,
      personNames: options.personNames ?? (async () => new Map()) }) : new Map(),
  ])
  // A board's things go with the board's project: the viewer's own projects of
  // the selected team, a live project for an organisation admin too.
  const readableProjects = new Set(readable)
  const things = new Map<string, HistoryThing>()
  for (const column of columnRows) {
    if (readableProjects.has(column.board.projectId)) {
      things.set(column.id, { ref: { kind: 'column', id: column.id, name: boardColumnDisplayName(column) },
        projectId: column.board.projectId })
    }
  }
  for (const label of labelRows) {
    if (readableProjects.has(label.projectId)) {
      things.set(label.id, { ref: { kind: 'label', id: label.id, name: label.name }, projectId: label.projectId })
    }
  }
  for (const type of typeRows) {
    if (readableProjects.has(type.projectId)) {
      things.set(type.id, { ref: { kind: 'type', id: type.id, name: type.name }, projectId: type.projectId })
    }
  }
  for (const epic of epicRows) {
    things.set(epic.id, { ref: { kind: 'epic', id: epic.id, name: epic.title ?? '' }, projectId: epic.projectId })
  }
  for (const file of fileRows) {
    things.set(file.id, { ref: { kind: 'file', id: file.id, name: file.filename }, projectId: taskProjectId })
  }
  return {
    things,
    comments: new Set(commentRows.map(({ id }) => id)),
    users: new Set(userRows.map(({ id }) => id)),
    agents: agentRows,
  }
}
