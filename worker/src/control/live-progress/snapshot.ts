import type { Prisma, PrismaClient } from '@prisma/client'
import { canUserReadRunDerivedRecord } from '@nessie/runtime'
import {
  AgentTodoStepProgressSchema, COLUMN_CATEGORIES, isAdminRole, LIVE_PROGRESS_DETAIL_MAX, LIVE_PROGRESS_TITLE_MAX,
  statusToCategory, type LiveProgressContent, type LiveProgressState,
} from '@nessie/schemas'
import { truncateUtf16Safe } from '@nessie/schemas/dev-model-preferences'
import { isTerminalAgentTodoRunStatus, personReadableTaskWhere, readTaskBoardLocations } from '@nessie/team-admin'

import type { PushRecipientContext } from '../push-recipient-authority.js'

/**
 * What a followed piece of work says right now (docs/standards/live-progress.md).
 * It is read from the work itself, as the person it is for may read it at this
 * moment, so no agent has to report anything and nothing they lost access to
 * reaches their phone.
 */

export const todoProgressSelect = {
  agentId: true, teamId: true, principalUserId: true, title: true, status: true,
  activeRun: { select: { status: true } },
  steps: { orderBy: { sequence: 'asc' }, select: { title: true, status: true, progress: true } },
} satisfies Prisma.AgentTodoSelect

export type TodoProgressRow = Prisma.AgentTodoGetPayload<{ select: typeof todoProgressSelect }>

const cut = (value: string | null | undefined, max: number): string | null => {
  const text = value?.replace(/\s+/g, ' ').trim()
  if (!text) return null
  return text.length <= max ? text : `${truncateUtf16Safe(text, max - 1).trimEnd()}…`
}

const NO_STEP_COUNT = { stepDone: null, stepTotal: null, stepUnit: null } as const

/** How far a checklist is. A skipped step is no part of the work. */
export const readTodoProgress = (todo: TodoProgressRow): LiveProgressContent => {
  const parts = todo.steps.filter((step) => step.status !== 'skipped')
  const count = (status: string): number => parts.filter((step) => step.status === status).length
  const done = count('completed')
  const failed = count('failed')
  const total = parts.length
  const running = parts.find((step) => step.status === 'running')
  const counted = AgentTodoStepProgressSchema.safeParse(running?.progress)
  const step = counted.success ? counted.data : null
  const stepShare = step?.total ? Math.min(1, step.done / step.total) : 0
  const working = todo.activeRun !== null && !isTerminalAgentTodoRunStatus(todo.activeRun.status)
  const state: LiveProgressState = todo.status === 'cancelled' ? 'stopped'
    : todo.status === 'completed' ? (failed > 0 && done === 0 ? 'failed' : 'done')
      : working ? 'working' : 'waiting'
  const next = running ?? parts.find((part) => part.status === 'pending')
  return {
    state,
    parts: 'steps',
    title: cut(todo.title, LIVE_PROGRESS_TITLE_MAX),
    detail: cut(next?.title, LIVE_PROGRESS_DETAIL_MAX),
    detailKey: null,
    done,
    total,
    fraction: state === 'done' ? 1 : total === 0 ? 0 : Math.min(1, (done + failed + stepShare) / total),
    ...(step ? { stepDone: step.done, stepTotal: step.total ?? null, stepUnit: step.unit ?? null } : NO_STEP_COUNT),
  }
}

const ticketSelect = {
  id: true, title: true, purpose: true, status: true, archivedAt: true, runId: true, projectId: true, boardId: true,
  updatedAt: true,
  type: { select: { role: true } },
  checklist: { select: { steps: { orderBy: { sequence: 'asc' }, select: { title: true, completedAt: true } } } },
} satisfies Prisma.TaskSelect

type Ticket = Prisma.TaskGetPayload<{ select: typeof ticketSelect }>

/** Cancelled work, and work put away unfinished, is no longer part of what is followed. */
const counts = (ticket: Pick<Ticket, 'status' | 'archivedAt'>): boolean =>
  ticket.status !== 'cancelled' && (ticket.archivedAt === null || ticket.status === 'done')

const ticketTitle = (ticket: Pick<Ticket, 'title' | 'purpose'>): string | null => ticket.title ?? ticket.purpose

const oneTicketState = (ticket: Ticket): LiveProgressState => !counts(ticket) ? 'stopped'
  : ticket.status === 'done' ? 'done'
    : ticket.status === 'failed' ? 'failed'
      : ticket.status === 'in_progress' ? 'working' : 'waiting'

/** How far several tickets are: a list somebody chose, or an epic's own. */
const groupProgress = (tickets: readonly Ticket[]) => {
  const open = tickets.filter(counts)
  const done = open.filter((ticket) => ticket.status === 'done').length
  const failed = open.filter((ticket) => ticket.status === 'failed').length
  const moving = open.filter((ticket) => ticket.status === 'in_progress')
    .sort((left, right) => right.updatedAt.getTime() - left.updatedAt.getTime())
  const state: LiveProgressState = open.length === 0 ? 'stopped'
    : done === open.length ? 'done'
      : done + failed === open.length ? 'failed'
        : moving.length ? 'working' : 'waiting'
  return { state, done, total: open.length, fraction: open.length ? done / open.length : 0,
    detail: cut(moving[0] && ticketTitle(moving[0]), LIVE_PROGRESS_DETAIL_MAX) }
}

/**
 * How far the followed tickets are, or null once the person can read none of
 * them. One ticket is as far as its epic's tickets, else its checklist, else
 * its column; several are as far as the number of them that is done.
 */
export const readTicketProgress = async (
  prisma: PrismaClient, ticketIds: readonly string[], reader: PushRecipientContext,
): Promise<LiveProgressContent | null> => {
  if (!reader.teamId || ticketIds.length === 0) return null
  const readableWhere = await personReadableTaskWhere(prisma, { organizationId: reader.organizationId,
    teamId: reader.teamId, userId: reader.userId, isOrganizationAdmin: isAdminRole(reader.organizationRole) })
  const read = async (where: Prisma.TaskWhereInput): Promise<Ticket[]> => {
    const rows = await prisma.task.findMany({ where: { AND: [readableWhere, where] }, select: ticketSelect })
    const allowed = await Promise.all(rows.map((row) => canUserReadRunDerivedRecord(prisma, {
      organizationId: reader.organizationId, runId: row.runId, userId: reader.userId,
      uoaIdentity: reader.uoaIdentity, liveEntitlements: reader.entitlements,
    })))
    return rows.filter((_, index) => allowed[index])
  }
  const tickets = await read({ id: { in: [...ticketIds] } })
  const [ticket] = tickets
  if (!ticket) return null
  if (ticketIds.length > 1) {
    return { ...groupProgress(tickets), parts: 'tickets', title: null, detailKey: null, ...NO_STEP_COUNT }
  }
  const title = cut(ticketTitle(ticket), LIVE_PROGRESS_TITLE_MAX)
  const state = oneTicketState(ticket)
  const children = ticket.type?.role === 'epic' ? await read({ parentTaskId: ticket.id }) : []
  if (children.some(counts)) {
    const group = groupProgress(children)
    // The epic itself decides when it is over; its tickets only say how far it is.
    const over = state === 'done' || state === 'failed' || state === 'stopped'
    return { ...group, state: over ? state : group.state === 'working' ? 'working' : state,
      fraction: state === 'done' ? 1 : group.fraction, parts: 'tickets', title, detailKey: null, ...NO_STEP_COUNT }
  }
  const steps = ticket.checklist?.steps ?? []
  if (steps.length > 0) {
    const done = steps.filter((step) => step.completedAt !== null).length
    return { state, parts: 'steps', title, detail: cut(steps.find((step) => step.completedAt === null)?.title,
      LIVE_PROGRESS_DETAIL_MAX), detailKey: null, done, total: steps.length,
    fraction: state === 'done' ? 1 : done / steps.length, ...NO_STEP_COUNT }
  }
  const column = (await readTaskBoardLocations(prisma, [ticket])).get(ticket.id)
  const category = statusToCategory(ticket.status)
  return { state, parts: 'steps', title, detail: cut(column?.column, LIVE_PROGRESS_DETAIL_MAX),
    detailKey: column?.columnSystemNameKey ?? null, done: 0, total: 0,
    fraction: category ? COLUMN_CATEGORIES.indexOf(category) / (COLUMN_CATEGORIES.length - 1) : 0, ...NO_STEP_COUNT }
}
