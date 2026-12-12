import type { PrismaClient } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'

import { BoardFilterSchema, DEFAULT_BOARD_FILTER, type BoardFilter } from '@nessie/schemas'

import { boardFilterWhere, boardTaskPoolWhere } from './board-placement.js'
import { isProjectAccessibleToUser, projectOwningTeamId } from './project-structure.js'

const readFilter = (value: unknown): BoardFilter => {
  const parsed = BoardFilterSchema.safeParse(value)
  return parsed.success ? parsed.data : DEFAULT_BOARD_FILTER
}

// An active organisation owner or admin reaches every project, so a watcher
// alert to one needs no project membership.
const isActiveOrganizationAdmin = async (
  prisma: PrismaClient,
  organizationId: string,
  userId: string,
): Promise<boolean> =>
  (await prisma.organizationMember.count({
    where: {
      organizationId,
      userId,
      // `ORGANIZATION_ADMIN_ROLES`, spelled as the column's enum values.
      role: { in: ['owner', 'admin'] },
      deactivatedAt: null,
    },
  })) > 0

/**
 * Telling a board's watchers that a ticket moved.
 *
 * Three rules decide who hears anything, and each exists because of a way this
 * gets loud or leaks:
 *
 * 1. **A first sync tells nobody.** Every row of an initial sync is a `created`
 *    (`board-source-apply.ts`: `existing ? 'updated' : 'created'`), so
 *    connecting a real Linear team is hundreds of creates in one run — 543 on
 *    the board this was written against. Nobody asked to be told that a board
 *    they just connected has tickets on it.
 * 2. **A sweep summarises; a webhook tells you per ticket.** The two callers are
 *    different questions: a webhook is "this one changed just now", a sweep is
 *    reconciliation and may carry a backlog after an outage.
 * 3. **A recipient who cannot read the task is dropped before anything is
 *    written.** The alert row, the message and the push all exist before any
 *    renderer runs, and a push lands on a lock screen — so refusing at render
 *    time would still have leaked the title. This is the check
 *    `docs/standards/disclosure-boundaries.md` asks for, at the write.
 */

export type BoardWatchChange = 'status' | 'assignee'

export type BoardWatchEvent = {
  taskId: string
  projectId: string
  organizationId: string
  /** Every notification is claimed on this, so two deliveries are one telling. */
  fingerprint: string
  changes: BoardWatchChange[]
}

/**
 * One person to tell. Watchers are people: an agent starts work from a
 * `ticket_changed` trigger instead (`board-watchers.ts`), so a legacy agent
 * row is never a recipient.
 */
export type BoardWatchRecipient = { kind: 'user'; userId: string; boardId: string; taskIds: string[] }

/**
 * Which boards in this project both contain the task and are watched.
 *
 * A board is a view, so a task the board's own filter hides is not on that
 * board and its watchers hear nothing about it.
 */
const watchedBoardsShowingTask = async (
  prisma: PrismaClient,
  event: { taskId: string; projectId: string },
): Promise<string[]> => {
  const boards = await prisma.board.findMany({
    where: { archivedAt: null,
      projectId: event.projectId,
      watchers: { some: { userId: { not: null } } },
    },
    select: { id: true, isDefault: true, filter: true },
  })
  if (boards.length === 0) return []

  const showing: string[] = []
  for (const board of boards) {
    const match = await prisma.task.count({
      where: {
        id: event.taskId,
        projectId: event.projectId,
        AND: [
          boardTaskPoolWhere({ id: board.id, isDefault: board.isDefault }),
          boardFilterWhere(readFilter(board.filter)),
        ],
      },
    })
    if (match > 0) showing.push(board.id)
  }
  return showing
}

/**
 * Claim the telling. Returns false when this exact change has already been
 * claimed — a sweep page and a webhook can both apply one change and both
 * arrive here, because the notify happens after the apply transaction commits
 * and nothing else keys on it.
 */
export const claimBoardWatchNotification = async (
  prisma: PrismaClient,
  event: { taskId: string; fingerprint: string },
): Promise<boolean> => {
  try {
    await prisma.operationReceipt.create({
      data: {
        scopeKind: OPERATION_RECEIPT_SCOPE.BOARD_WATCH_NOTIFICATION,
        scopeId: event.taskId,
        operationKey: event.fingerprint,
      },
    })
    return true
  } catch {
    // The unique key rejected it: somebody else is already telling this story.
    return false
  }
}

/**
 * Resolve who to tell, entitlement-filtered, collapsed to one entry per
 * recipient however many watched boards show the task.
 */
export const resolveBoardWatchRecipients = async (
  prisma: PrismaClient,
  events: BoardWatchEvent[],
): Promise<BoardWatchRecipient[]> => {
  if (events.length === 0) return []
  const organizationId = events[0]!.organizationId

  const byUser = new Map<string, { boardId: string; taskIds: Set<string> }>()

  for (const event of events) {
    const boardIds = await watchedBoardsShowingTask(prisma, event)
    if (boardIds.length === 0) continue
    const watchers = await prisma.boardWatcher.findMany({
      where: { boardId: { in: boardIds }, userId: { not: null } },
      select: { boardId: true, userId: true },
    })
    for (const watcher of watchers) {
      if (!watcher.userId) continue
      const existing = byUser.get(watcher.userId)
      if (existing) existing.taskIds.add(event.taskId)
      else byUser.set(watcher.userId, { boardId: watcher.boardId, taskIds: new Set([event.taskId]) })
    }
  }

  const projectId = events[0]!.projectId
  const recipients: BoardWatchRecipient[] = []
  // The alert is about this project, so its own team is the boundary.
  const teamId = await projectOwningTeamId(prisma, projectId)
  if (!teamId) return recipients

  for (const [userId, entry] of byUser) {
    // Rule 3: entitlement before any write. An organisation owner or admin
    // reads every project; anybody else needs a membership.
    const allowed = await isProjectAccessibleToUser(
      prisma,
      {
        isOrganizationAdmin: await isActiveOrganizationAdmin(prisma, organizationId, userId),
        organizationId,
        teamId,
        userId,
      },
      projectId,
    )
    if (!allowed) continue
    recipients.push({ kind: 'user', userId, boardId: entry.boardId, taskIds: [...entry.taskIds] })
  }

  return recipients
}
