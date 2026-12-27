import type { PrismaClient } from '@prisma/client'
import {
  ACTIVITY_MAX_PAGE_SIZE, TICKET_WORK_ACTIVITY_EVENT_TYPES,
  ACTIVITY_PAGE_SIZE,
  parseAgentId,
  parseUserId,
  type ActivityActor,
  type ActivityPageEnd,
  type ActivityRef,
  type TicketActivityEntry,
  type TicketActivityPage,
  type TicketActivityQuery,
} from '@nessie/schemas'

import { presentWorkHistory } from './ticket-work-history.js'
import { listableCommentWhere } from './task-comments.js'
import type { ProjectViewer } from './project-structure.js'
import { findAccessibleTask } from './task-access.js'
import type { TicketPersonNames } from './ticket-actor-display.js'
import { TICKET_HISTORY_EVENT_TYPES, repositoryFeedbackEventWhere, ticketHistoryDraft,
  type HistoryLink, type HistorySlot, type TicketHistoryDraft } from './ticket-history-events.js'

export { repositoryFeedbackEventWhere }
import { resolveTicketHistoryLinks } from './ticket-history-links.js'

/**
 * A ticket's history: what changed on it and who changed it, newest first,
 * read from the ticket's own journal (`TaskEvent`) through the one function
 * the route and the worker's `ticket_activity` builtin both call
 * (docs/standards/history-reads.md).
 *
 * The ticket is admitted before a journal row is read, so a missing, hidden
 * or another team's ticket answers as missing and costs no read of its rows.
 * The page then takes one row past the limit and resolves what those rows
 * name under the reader's current authority. A row past the limit that can be
 * stated is what makes `more` true. The first row that cannot — it names
 * something that is gone or is not the reader's to see now — ends the page
 * there: it is not returned, it takes no slot, and nothing older is, because
 * a list with a hole in it reads as complete.
 *
 * The journal is never pruned: a ticket's history is kept for as long as the
 * ticket exists.
 */
export class TicketHistoryError extends Error {
  constructor(readonly code: 'NOT_FOUND' | 'CURSOR_INVALID') {
    super(code)
  }
}

const UUID_PATTERN = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const CURSOR = new RegExp(`^(\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z)_(${UUID_PATTERN})$`, 'i')
const AGENT_BY = 'agent:'

type Row = { createdAt: Date; id: string }
type Position = { at: Date; id: string }

/** A cursor is only ever one this read returned; anything else is refused, not guessed at. */
const positionOf = (cursor: string): Position => {
  const match = CURSOR.exec(cursor)
  const [, time, id] = match ?? []
  const at = time === undefined ? new Date(NaN) : new Date(time)
  if (id === undefined || Number.isNaN(at.getTime())) throw new TicketHistoryError('CURSOR_INVALID')
  return { at, id }
}

const slotsOf = (draft: TicketHistoryDraft): HistorySlot[] =>
  [draft.from, draft.to, ...draft.added, ...draft.removed].flatMap((slot) => slot ? [slot] : [])

export const readTicketActivity = async (
  prisma: PrismaClient,
  viewer: ProjectViewer,
  taskId: string,
  query: TicketActivityQuery,
  options: {
    timeline?: boolean
    personNames?: TicketPersonNames
    /** Told once for every project the returned changes name; a run records each as a read. */
    onProjectRead?: (projectId: string) => void
  } = {},
): Promise<TicketActivityPage> => {
  const task = await findAccessibleTask(prisma, viewer, taskId)
  if (!task) throw new TicketHistoryError('NOT_FOUND')
  const limit = Math.max(1, Math.min(Math.trunc(query.limit ?? ACTIVITY_PAGE_SIZE), ACTIVITY_MAX_PAGE_SIZE))
  const before = query.before === undefined ? null : positionOf(query.before)
  const rows = await prisma.taskEvent.findMany({
    where: {
      taskId: task.id,
      eventType: { in: options.timeline ? [...TICKET_HISTORY_EVENT_TYPES, ...TICKET_WORK_ACTIVITY_EVENT_TYPES]
        : TICKET_HISTORY_EVENT_TYPES },
      AND: [repositoryFeedbackEventWhere(task.projectId, viewer.teamId)],
      ...(before ? { OR: [{ createdAt: { lt: before.at } }, { createdAt: before.at, id: { lt: before.id } }] } : {}),
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    select: { createdAt: true, eventType: true, id: true, payload: true },
  })
  const workRows = options.timeline ? rows.filter(row =>
    TICKET_WORK_ACTIVITY_EVENT_TYPES.some(type => type === row.eventType)) : []
  const milestones = new Map((workRows.length ? await presentWorkHistory(prisma, workRows, {
    organizationId: viewer.organizationId, teamId: viewer.teamId, viewerUserId: viewer.userId,
    ...(options.personNames ? { personNames: options.personNames } : {}),
  }) : []).map(item => [item.id, item]))
  const parsed: Array<{ draft: TicketHistoryDraft | 'unstateable' | null; row: Row }> = rows.map((row) => {
    const history = ticketHistoryDraft(row.eventType, row.payload)
    return { draft: history === null ? null : history.draft, row }
  })
  const stated: Array<{ draft: TicketHistoryDraft; row: Row }> = parsed.flatMap(({ draft, row }) =>
    draft !== null && draft !== 'unstateable' ? [{ draft, row }] : [])
  const links: HistoryLink[] = stated.flatMap(({ draft }) => [
    ...slotsOf(draft).flatMap((slot) => 'link' in slot ? [slot.link] : []),
    ...draft.hidden,
    // An author whose row is gone cannot be expressed, so the page asks about authors too.
    ...(draft.by && !draft.by.includes(':') ? [{ kind: 'user' as const, userId: draft.by }] : []),
  ])
  // The comment row owns authorship. Older event payloads do not always have a by field.
  const commentIds = options.timeline ? links.flatMap(link => link.kind === 'comment' ? [link.id] : []) : []
  const comments = new Map((commentIds.length ? await prisma.taskComment.findMany({
    where: { ...listableCommentWhere, taskId, id: { in: commentIds } },
    select: { id: true, body: true, authorAgentId: true },
  }) : []).map(row => [row.id, row]))
  // Authors and links share the viewer-scoped agent projection, including private delegation.
  const agentIds = [
    ...[...comments.values()].flatMap(row => row.authorAgentId ? [row.authorAgentId] : []),
    ...stated.flatMap(({ draft }) => draft.by?.startsWith(AGENT_BY) ? [draft.by.slice(AGENT_BY.length)] : []),
    ...links.flatMap((link) => link.kind === 'agent' ? [link.agentId] : []),
  ]
  const resolved = await resolveTicketHistoryLinks(prisma, viewer, task.id, links, agentIds, task.projectId, options)

  /** One side of a change as it is now, with the projects its name belongs to. */
  type Side = { projects: string[]; ref: ActivityRef | null }
  const agentRef = (id: string): Extract<ActivityRef, { kind: 'agent' | 'delegated' }> | null => {
    const display = resolved.agents.get(id)
    if (!display || display.kind === 'unavailable') return null
    return display.kind === 'agent'
      ? { kind: 'agent', agentId: parseAgentId(display.id) } : { kind: 'delegated', owner: display.owner }
  }
  /** What a slot is now, or null when its name is gone or is not the reader's. */
  const resolveSlot = (slot: HistorySlot): Side | null => {
    if ('value' in slot) return { projects: [], ref: slot.value }
    const { link } = slot
    if (link.kind === 'comment') return { projects: [], ref: null }
    if (link.kind === 'user') {
      return resolved.users.has(link.userId)
        ? { projects: [], ref: { kind: 'user', userId: parseUserId(link.userId) } } : null
    }
    if (link.kind === 'agent') {
      const agent = agentRef(link.agentId)
      return agent === null ? null : { projects: [], ref: agent }
    }
    const thing = resolved.things.get(link.id)
    return thing === undefined ? null : { projects: thing.projectId ? [thing.projectId] : [], ref: thing.ref }
  }
  const actorOf = (by: string | null): ActivityActor => {
    if (by === null) return { kind: 'system' }
    if (by.startsWith('source:')) return { kind: 'source' }
    if (by.startsWith(AGENT_BY)) {
      const agent = agentRef(by.slice(AGENT_BY.length))
      return agent === null ? { kind: 'unavailable' } : agent
    }
    return resolved.users.has(by) ? { kind: 'user', userId: parseUserId(by) } : { kind: 'unavailable' }
  }
  const NO_SIDE: Side = { projects: [], ref: null }
  const refsOf = (sides: readonly Side[]): ActivityRef[] => sides.flatMap((side) => side.ref ? [side.ref] : [])
  /**
   * The change a stated row describes with every project its names belong
   * to, or null when one of them is gone or is not the reader's now.
   */
  const entryOf = (draft: TicketHistoryDraft, row: Row): { entry: TicketActivityEntry; projects: string[] } | null => {
    const sides: Side[] = []
    for (const slot of [draft.from, draft.to, ...draft.added, ...draft.removed]) {
      const side = slot === null ? NO_SIDE : resolveSlot(slot)
      if (side === null) return null
      sides.push(side)
    }
    const commentId = draft.hidden.find(link => link.kind === 'comment')?.id
    const comment = draft.kind === 'comment_added' && commentId ? comments.get(commentId) : undefined
    const actor = actorOf(comment?.authorAgentId ? AGENT_BY + comment.authorAgentId : draft.by)
    const display = options.timeline && actor.kind === 'agent' ? resolved.agents.get(actor.agentId) : null
    if (!draft.hidden.every((link) => link.kind === 'comment' && resolved.comments.has(link.id))) return null
    return {
      entry: {
        id: row.id, at: row.createdAt.toISOString(), kind: draft.kind,
        actor: actor.kind === 'agent' && display?.kind === 'agent' ? { ...actor, name: display.name } : actor,
        ...(comment ? { comment: comment.body } : {}),
        from: sides[0]?.ref ?? null, to: sides[1]?.ref ?? null,
        added: refsOf(sides.slice(2, 2 + draft.added.length)),
        removed: refsOf(sides.slice(2 + draft.added.length)),
      },
      projects: sides.flatMap((side) => side.projects),
    }
  }

  const entries: TicketActivityEntry[] = []
  // A ticket can move between projects, so a name on it may belong to another
  // one; a run that reads the page records each of them.
  const projects = new Set(task.projectId ? [task.projectId] : [])
  let end: ActivityPageEnd = 'history'
  for (const { draft, row } of parsed) {
    const work = milestones.get(row.id)
    const statedChange: { entry: TicketActivityEntry; projects: string[] } | null = work ? {
      entry: { id: row.id, at: work.at, kind: 'work', work, actor: { kind: 'system' },
        from: null, to: null, added: [], removed: [] }, projects: [],
    } : draft === null || draft === 'unstateable' ? null : entryOf(draft, row)
    if (statedChange === null) {
      end = 'unavailable'
      break
    }
    // One row past the limit that can be stated is what promises a further page.
    if (entries.length === limit) {
      end = 'page'
      break
    }
    entries.push(statedChange.entry)
    for (const projectId of statedChange.projects) projects.add(projectId)
  }
  for (const projectId of projects) options.onProjectRead?.(projectId)
  const last = entries.at(-1)
  return {
    entries,
    more: end === 'page',
    next: end === 'page' && last ? `${last.at}_${last.id}` : null,
    end,
    retention: { kind: 'with_thing' },
  }
}
