import type { Prisma, PrismaClient, TaskPriority, TaskStatus } from '@prisma/client'
import {
  type PaginationDirection,
  type PaginationMeta,
} from '@nessie/schemas'
import { openOpaqueCursor, sealOpaqueCursor } from '@nessie/runtime'

import { readLinearBoardProjection } from './linear-board-projection.js'
import { boardTaskPoolWhere } from './board-placement.js'
import { ticketAssigneeUserWhere } from './ticket-assignee-filter.js'
import { mapProjectTask, projectTaskInclude, type ProjectTaskRecord } from './project-task-records.js'
import { isUuid } from './task-access.js'
import {
  cursorFilterKey, parseCursor, searchAnchor, decodeSearchAnchor, encodeSearchAnchor, searchOrder,
  searchCursorWhere, type SearchAnchor, type TicketSearchCursor,
} from './ticket-search-cursor.js'
import { listTicketTextMatches } from './ticket-search-match.js'

/**
 * Searching the ticket pool — the read behind the assistant's `ticket_search`.
 *
 * Its own module rather than more of `project-tasks.ts`: that file is the
 * ticket *lifecycle* (create, assign, move, transition, archive) and is at the
 * file cap. Finding work is a different responsibility, and it is the one that
 * has to understand people the lifecycle never mentions — the provider users a
 * mirrored item names that Nessie has no account for.
 */

export const TICKET_SEARCH_LIMIT = 50
export const TICKET_SEARCH_MAX_LIMIT = 200

export type TicketSearchFilters = {
  /**
   * Words in any language, each a prefix, matched as the shared search
   * matches them (`listTicketTextMatches`): the title, purpose and detail, a
   * comment, a text or number field value or a chosen option's label; or a
   * ticket id or a mirrored ticket's exact key such as ENG-214.
   */
  text?: string
  projectId?: string
  boardId?: string
  status?: TaskStatus
  priority?: TaskPriority
  assigneeUserId?: string
  assigneeAgentId?: string
  /**
   * A provider person no `BoardSourceIdentityLink` resolves, named either by
   * the provider's own id for them or by the display name the card shows.
   * They have no user id, so they cannot be reached through `assigneeUserId`
   * — and before this they could not be searched for at all.
   */
  unmappedAssignee?: string
  /** Nobody at all: no colleague, no agent, and no provider person either. */
  unassigned?: boolean
  /** One of the board's types, or `'none'` for tickets with no type. */
  typeId?: string | 'none'
  /** Epics only (`true`), or every ticket that is not an epic (`false`). */
  isEpic?: boolean
  /**
   * The tickets of one epic, or `'none'` for tickets in no epic. An epic the
   * caller may not read — or no epic at all — has no tickets to list, so an
   * id never confirms a ticket exists.
   */
  parentTaskId?: string | 'none'
  includeArchived?: boolean
  /** Opaque updated-at keyset cursor for a person-facing result page. */
  cursor?: string
  direction?: PaginationDirection
  limit?: number
}

/**
 * Every `TicketSearchFilters` key, at runtime. The record type makes a new
 * filter a compile error here until it is listed, and a caller that mirrors the
 * filters (`nessie_task_search`) holds a parity test against this list.
 */
const FILTER_KEYS: Record<keyof TicketSearchFilters, true> = {
  text: true, projectId: true, boardId: true, status: true, priority: true, assigneeUserId: true,
  assigneeAgentId: true, unmappedAssignee: true, unassigned: true, typeId: true, isEpic: true,
  parentTaskId: true, includeArchived: true, cursor: true, direction: true, limit: true,
}
export const TICKET_SEARCH_FILTER_KEYS = Object.keys(FILTER_KEYS) as (keyof TicketSearchFilters)[]

/**
 * `remoteAssigneeDisplay` is written only when no identity link resolved
 * (`board-source-apply.ts`), so "has a display name" is the durable test for
 * unmapped, and it is the same one the board card and its filter use.
 */
const UNMAPPED_LINK: Prisma.TaskExternalLinkWhereInput = {
  remoteAssigneeDisplay: { not: null },
}

const unmappedWhere = (needle: string): Prisma.TaskWhereInput => ({
  externalLink: {
    ...UNMAPPED_LINK,
    OR: [
      { remoteAssigneeExternalId: needle },
      { remoteAssigneeDisplay: { contains: needle, mode: 'insensitive' } },
    ],
  },
})

/** One ticket-search page, keyset-ordered by activity time then id. */
export type ProjectTaskSearchPage = {
  data: ProjectTaskRecord[]
  meta: PaginationMeta
}

export type SearchProjectTasksOptions = {
  /**
   * The caller's explicit project entitlement in the selected team; undefined
   * means all org projects, which only a filter-only list may ask for. A text
   * search names its projects, because they are its admission.
   */
  projectIds?: string[]
  /** Run-derived records pass the caller's canonical disclosure decision here. */
  isReadable: (task: ProjectTaskRecord) => Promise<boolean>
  /**
   * Human paging binds a hidden-candidate continuation to this exact viewer.
   * `credentialId` also binds it to the agent credential that issued it, so
   * another credential of the same person cannot continue it.
   */
  continuation?: { secret: string; userId: string; credentialId?: string }
}

export class TicketSearchCursorError extends Error {}

const TICKET_SEARCH_SCAN_LIMIT = 200
const TICKET_SEARCH_CURSOR_PREFIX = 'tsc1.'
const TICKET_SEARCH_CURSOR_KEY_PURPOSE = 'nessie.ticket-search-cursor.v1\0'
const TICKET_SEARCH_CURSOR_TTL_MS = 10 * 60 * 1000

/**
 * The hierarchy filters as a `where` fragment (docs/standards/ticket-types-and-epics.md):
 * an epic's own tickets, tickets in no epic, epics or everything else, and a
 * type or none.
 */
const hierarchyWhere = (filters: TicketSearchFilters): Prisma.TaskWhereInput[] => [
  ...(filters.typeId === 'none' ? [{ typeId: null }] : filters.typeId ? [{ typeId: filters.typeId }] : []),
  ...(filters.isEpic === true ? [{ type: { is: { role: 'epic' as const } } }] : []),
  ...(filters.isEpic === false ? [{ OR: [{ typeId: null }, { type: { is: { role: 'standard' as const } } }] }] : []),
  ...(filters.parentTaskId === 'none'
    ? [{ parentTaskId: null }]
    : filters.parentTaskId ? [{ parentTaskId: filters.parentTaskId }] : []),
]

const EMPTY_PAGE: ProjectTaskSearchPage = { data: [], meta: { hasMore: false, nextCursor: null, prevCursor: null } }

/**
 * Whether the epic an epic's-tickets search names is one the caller may read:
 * an epic-role ticket of an entitled project that passes the caller's own
 * disclosure decision. Anything else lists nothing.
 */
const canListEpicTickets = async (
  prisma: PrismaClient,
  organizationId: string,
  epicId: string,
  options: SearchProjectTasksOptions,
): Promise<boolean> => {
  if (!isUuid(epicId)) return false
  const epic = await prisma.task.findFirst({
    where: {
      id: epicId,
      organizationId,
      projectId: options.projectIds ? { in: options.projectIds } : { not: null },
      type: { is: { role: 'epic' } },
    },
    include: projectTaskInclude,
  })
  return epic ? options.isReadable(mapProjectTask(epic)) : false
}

/**
 * Tickets matching every filter given, newest activity first.
 *
 * Every caller supplies project entitlement rather than the generic task-list
 * visibility predicate: projectless, owned, or assigned cross-project tickets
 * have no project board doorway and must not appear in this search. The
 * readable callback runs during the keyset walk, so a restricted run cannot
 * make a short page, an inaccessible title, or a false next-page signal.
 *
 * Text narrows to the tickets the shared matcher admits inside its own query
 * (every match, unranked: this list keeps its keyset order and paging), so a
 * hidden ticket never reaches the walk or spends its scan budget.
 */
export const searchProjectTasks = async (
  prisma: PrismaClient,
  organizationId: string,
  filters: TicketSearchFilters,
  options: SearchProjectTasksOptions,
): Promise<ProjectTaskSearchPage> => {
  if (options.projectIds?.length === 0) return EMPTY_PAGE
  if (
    filters.parentTaskId
    && filters.parentTaskId !== 'none'
    && !(await canListEpicTickets(prisma, organizationId, filters.parentTaskId, options))
  ) return EMPTY_PAGE
  const board = filters.boardId
    ? await prisma.board.findFirst({
        where: { id: filters.boardId, organizationId },
        select: { id: true, isDefault: true, projectId: true, managedSourceId: true },
      })
    : null
  if (filters.boardId && !board) return EMPTY_PAGE
  const managed = board?.managedSourceId ? await readLinearBoardProjection(prisma, board.id, options.projectIds) : null

  const text = filters.text?.trim()
  const unmapped = filters.unmappedAssignee?.trim()
  const filterKey = cursorFilterKey(filters, options.projectIds)
  const parentOrder = Boolean(filters.parentTaskId && filters.parentTaskId !== 'none')
  const decodedKeysetCursor = decodeSearchAnchor(filters.cursor)
  let cursor = decodedKeysetCursor
    ? { ...decodedKeysetCursor, anchorVisible: false, inclusive: false }
    : null
  if (filters.cursor && options.continuation) {
    try {
      const decoded = parseCursor(openOpaqueCursor({
        keyPurpose: TICKET_SEARCH_CURSOR_KEY_PURPOSE,
        prefix: TICKET_SEARCH_CURSOR_PREFIX,
        secret: options.continuation.secret,
      }, filters.cursor))
      if (
        !decoded
        || decoded.expiresAt < Date.now()
        || decoded.filterKey !== filterKey
        || decoded.organizationId !== organizationId
        || decoded.userId !== options.continuation.userId
        || (decoded.credentialId ?? null) !== (options.continuation.credentialId ?? null)
      ) throw new TicketSearchCursorError('Invalid task search cursor')
      cursor = {
        anchorVisible: decoded.anchorVisible,
        createdAt: new Date(decoded.createdAt),
        id: decoded.id,
        inclusive: decoded.inclusive,
        ...(decoded.parentPosition !== undefined ? { parentPosition: decoded.parentPosition } : {}),
      }
    } catch (error) {
      if (error instanceof TicketSearchCursorError) throw error
      throw new TicketSearchCursorError('Invalid task search cursor')
    }
  }
  if (cursor && parentOrder && cursor.parentPosition === undefined) throw new TicketSearchCursorError('Invalid epic order cursor')
  if (filters.cursor && !cursor) throw new TicketSearchCursorError('Invalid task search cursor')
  if (text && !options.projectIds) throw new Error('A ticket text search needs the projects it may read')
  const textMatches = text && options.projectIds
    ? await listTicketTextMatches(prisma, {
        organizationId,
        projectIds: options.projectIds,
        includeArchived: Boolean(filters.includeArchived || managed),
      }, text)
    : null
  const direction = filters.direction ?? 'forward'
  const limit = Math.min(filters.limit ?? TICKET_SEARCH_LIMIT, TICKET_SEARCH_MAX_LIMIT)
  const readable: ProjectTaskRecord[] = []
  let scanCursor = cursor
  let scanned = 0
  let exhausted = false
  let lastScanned: SearchAnchor | undefined

  while (readable.length <= limit && scanned < TICKET_SEARCH_SCAN_LIMIT) {
    const take = Math.min(limit + 1, TICKET_SEARCH_SCAN_LIMIT - scanned)
    const cursorWhere = searchCursorWhere(parentOrder, direction, scanCursor)
    const tasks = await prisma.task.findMany({
      where: {
        organizationId,
        projectId: { not: null },
        // Channel-root projects back standalone/internal conversations. They
        // deliberately have no project-board surface for a human search row.
        project: { channelRoot: false },
        ...(filters.status ? { status: filters.status } : {}),
        ...(filters.priority ? { priority: filters.priority } : {}),
        ...(filters.assigneeAgentId ? { assigneeAgentId: filters.assigneeAgentId } : {}),
        ...(filters.unassigned
          ? { assigneeUserId: null, assigneeAgentId: null, NOT: { externalLink: UNMAPPED_LINK } }
          : {}),
        ...(filters.includeArchived || managed ? {} : { archivedAt: null }),
        AND: [
          ...(filters.assigneeUserId ? [ticketAssigneeUserWhere(filters.assigneeUserId)] : []),
          ...(board ? managed ? [managed.where] : [{ projectId: board.projectId }, boardTaskPoolWhere(board)] : []),
          ...(filters.projectId && !(managed?.aggregate && filters.projectId === board?.projectId)
            ? [{ projectId: filters.projectId }] : []),
          ...(options.projectIds ? [{ projectId: { in: options.projectIds } }] : []),
          ...(textMatches ? [{ id: { in: textMatches } }] : []),
          ...(unmapped ? [unmappedWhere(unmapped)] : []),
          ...hierarchyWhere(filters),
          ...(cursorWhere ? [cursorWhere] : []),
        ],
      },
      include: projectTaskInclude,
      orderBy: searchOrder(parentOrder, direction),
      take,
    })
    scanned += tasks.length
    if (tasks.length < take) exhausted = true
    const candidates = tasks.map(mapProjectTask)
    const permitted = await Promise.all(candidates.map((task) => options.isReadable(task)))
    for (const [index, task] of candidates.entries()) {
      if (permitted[index]) readable.push(task)
      if (readable.length > limit) break
    }
    if (readable.length > limit || exhausted || tasks.length === 0) break
    const scannedTask = tasks.at(-1)
    if (!scannedTask) break
    lastScanned = searchAnchor(scannedTask)
    scanCursor = { ...lastScanned, anchorVisible: false, inclusive: false }
  }

  const hasAdjacentReadable = readable.length > limit
  const hasBudgetContinuation = !exhausted && scanned >= TICKET_SEARCH_SCAN_LIMIT
  const data = direction === 'backward'
    ? readable.slice(0, limit).reverse()
    : readable.slice(0, limit)
  const first = data.at(0)
  const last = data.at(-1)
  const cursorFor = (
    anchor: SearchAnchor | undefined,
    cursorOptions: { anchorVisible?: boolean; inclusive?: boolean } = {},
  ): string | null => {
    if (!anchor) return null
    if (!options.continuation) return encodeSearchAnchor(anchor, parentOrder)
    return sealOpaqueCursor({
      keyPurpose: TICKET_SEARCH_CURSOR_KEY_PURPOSE,
      prefix: TICKET_SEARCH_CURSOR_PREFIX,
      secret: options.continuation.secret,
    }, {
      anchorVisible: Boolean(cursorOptions.anchorVisible),
      createdAt: anchor.createdAt.toISOString(),
      expiresAt: Date.now() + TICKET_SEARCH_CURSOR_TTL_MS,
      filterKey,
      id: anchor.id,
      inclusive: Boolean(cursorOptions.inclusive),
      organizationId,
      userId: options.continuation.userId,
      ...(options.continuation.credentialId ? { credentialId: options.continuation.credentialId } : {}),
      ...(parentOrder ? { parentPosition: anchor.parentPosition ?? null } : {}),
      version: 1,
    } satisfies TicketSearchCursor)
  }
  const firstAnchor = first ? searchAnchor(first) : undefined
  const lastAnchor = last ? searchAnchor(last) : undefined
  const nextAnchor = hasAdjacentReadable ? lastAnchor : lastScanned
  const sameAnchor = (
    left: SearchAnchor | undefined,
    right: SearchAnchor | undefined,
  ): boolean => Boolean(left && right && left.id === right.id && left.createdAt.getTime() === right.createdAt.getTime())

  return direction === 'backward'
    ? {
        data,
        meta: {
          // With only hidden rows in this bounded backwards walk, anchor the
          // return trip at the last scanned row. A forward query from that
          // private, authenticated boundary rescans the hidden stretch and
          // reaches the visible page without exposing a candidate id.
          // A backwards request always has a known page to return to, even
          // when its preceding candidates were all filtered out.
          hasMore: Boolean(cursor),
          nextCursor: cursor && (last
            ? cursorFor(lastAnchor, { anchorVisible: true })
            : hasBudgetContinuation
              ? cursorFor(lastScanned)
              : cursorFor(cursor, {
                  anchorVisible: cursor.anchorVisible,
                  inclusive: cursor.anchorVisible,
                })),
          prevCursor: hasAdjacentReadable
            ? cursorFor(firstAnchor, { anchorVisible: true })
            : hasBudgetContinuation
              ? cursorFor(lastScanned, { anchorVisible: sameAnchor(lastScanned, firstAnchor) })
              : null,
        },
      }
    : {
        data,
        meta: {
          hasMore: hasAdjacentReadable || hasBudgetContinuation,
          nextCursor: hasAdjacentReadable || hasBudgetContinuation
            ? cursorFor(nextAnchor, { anchorVisible: sameAnchor(nextAnchor, lastAnchor) })
            : null,
          // A budget-limited page can contain only hidden candidates. Its
          // input cursor is still the reverse doorway; without it the generic
          // pager treats the page as stale and strands the search at page 0.
          prevCursor: cursor && (first
            ? cursorFor(firstAnchor, { anchorVisible: true })
            : cursorFor(cursor, {
                anchorVisible: cursor.anchorVisible,
                inclusive: cursor.anchorVisible,
              })),
        },
      }
}

/** A provider person holding tickets that no Nessie account answers for. */
export type UnmappedTicketPerson = {
  provider: 'jira' | 'linear' | 'trello' | 'github'
  externalUserId: string | null
  displayName: string
  /** How many tickets in scope they are currently named on. */
  ticketCount: number
}

/**
 * The unmapped people a search can be narrowed to.
 *
 * There is no roster to read: an unmapped person exists only as the assignee
 * of a mirrored ticket, which is exactly what makes them worth listing — an
 * assistant asked "what is Ada working on" has no other way to discover that
 * Ada is a Linear user with no Nessie account. Reading the tickets is also
 * what lets the answer say how much they are holding.
 */
export const listUnmappedTicketPeople = async (
  prisma: PrismaClient,
  organizationId: string,
  options: { projectId?: string } = {},
): Promise<UnmappedTicketPerson[]> => {
  const links = await prisma.taskExternalLink.findMany({
    where: {
      organizationId,
      ...UNMAPPED_LINK,
      ...(options.projectId ? { task: { projectId: options.projectId } } : {}),
      task: { archivedAt: null, ...(options.projectId ? { projectId: options.projectId } : {}) },
    },
    select: {
      remoteAssigneeExternalId: true,
      remoteAssigneeDisplay: true,
      source: { select: { provider: true } },
    },
  })

  const people = new Map<string, UnmappedTicketPerson>()
  for (const link of links) {
    const displayName = link.remoteAssigneeDisplay
    if (!displayName) continue
    const provider = link.source.provider
    // The provider scopes its own ids, so it is part of the identity; the name
    // is only a fallback for a provider that gave us no id.
    const key = `${provider}:${link.remoteAssigneeExternalId ?? displayName}`
    const existing = people.get(key)
    if (existing) existing.ticketCount += 1
    else {
      people.set(key, {
        provider,
        externalUserId: link.remoteAssigneeExternalId,
        displayName,
        ticketCount: 1,
      })
    }
  }
  return [...people.values()].sort((a, b) => a.displayName.localeCompare(b.displayName))
}
