import { createHash } from 'node:crypto'
import type { Prisma, PrismaClient, TaskPriority, TaskStatus } from '@prisma/client'
import {
  decodeKeysetCursor,
  encodeKeysetCursor,
  type PaginationDirection,
  type PaginationMeta,
} from '@nessie/schemas'
import { openOpaqueCursor, sealOpaqueCursor } from '@nessie/runtime'

import { boardTaskPoolWhere } from './board-placement.js'
import { mapProjectTask, projectTaskInclude, type ProjectTaskRecord } from './project-task-records.js'
import { isUuid } from './task-access.js'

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
  /** Matched against title, purpose, detail and the provider's own key. */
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
 * `remoteAssigneeDisplay` is written only when no identity link resolved
 * (`board-source-apply.ts`), so "has a display name" is the durable test for
 * unmapped, and it is the same one the board card and its filter use.
 */
const UNMAPPED_LINK: Prisma.TaskExternalLinkWhereInput = {
  remoteAssigneeDisplay: { not: null },
}

const textWhere = (text: string): Prisma.TaskWhereInput => ({
  OR: [
    { title: { contains: text, mode: 'insensitive' } },
    { purpose: { contains: text, mode: 'insensitive' } },
    { detail: { contains: text, mode: 'insensitive' } },
    // The provider's key is how a person refers to a mirrored ticket out loud
    // ("what happened to ENG-214?"), so it is part of the text a search covers.
    { externalLink: { externalKey: { contains: text, mode: 'insensitive' } } },
  ],
})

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
  /** The caller's explicit project entitlement; undefined means all org projects. */
  projectIds?: string[]
  /** Run-derived records pass the caller's canonical disclosure decision here. */
  isReadable: (task: ProjectTaskRecord) => Promise<boolean>
  /** Human paging binds a hidden-candidate continuation to this exact viewer. */
  continuation?: { secret: string; userId: string }
}

export class TicketSearchCursorError extends Error {}

const TICKET_SEARCH_SCAN_LIMIT = 200
const TICKET_SEARCH_CURSOR_PREFIX = 'tsc1.'
const TICKET_SEARCH_CURSOR_KEY_PURPOSE = 'nessie.ticket-search-cursor.v1\0'
const TICKET_SEARCH_CURSOR_TTL_MS = 10 * 60 * 1000

type TicketSearchCursor = {
  anchorVisible: boolean
  createdAt: string
  expiresAt: number
  filterKey: string
  id: string
  inclusive: boolean
  organizationId: string
  userId: string
  version: 1
}

const cursorFilterKey = (filters: TicketSearchFilters, projectIds: string[] | undefined): string =>
  createHash('sha256').update(JSON.stringify({
    assigneeAgentId: filters.assigneeAgentId ?? null,
    assigneeUserId: filters.assigneeUserId ?? null,
    boardId: filters.boardId ?? null,
    includeArchived: Boolean(filters.includeArchived),
    isEpic: filters.isEpic ?? null,
    limit: Math.min(filters.limit ?? TICKET_SEARCH_LIMIT, TICKET_SEARCH_MAX_LIMIT),
    parentTaskId: filters.parentTaskId ?? null,
    priority: filters.priority ?? null,
    projectId: filters.projectId ?? null,
    projectIds: projectIds ? [...new Set(projectIds)].sort() : null,
    status: filters.status ?? null,
    text: filters.text?.trim() ?? null,
    typeId: filters.typeId ?? null,
    unmappedAssignee: filters.unmappedAssignee?.trim() ?? null,
    unassigned: Boolean(filters.unassigned),
  })).digest('base64url')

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

const parseCursor = (value: unknown): TicketSearchCursor | null => {
  if (!value || typeof value !== 'object') return null
  const cursor = value as Partial<TicketSearchCursor>
  if (
    typeof cursor.anchorVisible !== 'boolean'
    || typeof cursor.createdAt !== 'string'
    || typeof cursor.expiresAt !== 'number'
    || typeof cursor.filterKey !== 'string'
    || typeof cursor.id !== 'string'
    || typeof cursor.inclusive !== 'boolean'
    || typeof cursor.organizationId !== 'string'
    || typeof cursor.userId !== 'string'
    || cursor.version !== 1
    || Number.isNaN(new Date(cursor.createdAt).getTime())
    || !Number.isFinite(cursor.expiresAt)
  ) return null
  return cursor as TicketSearchCursor
}

/**
 * Tickets matching every filter given, newest activity first.
 *
 * Every caller supplies project entitlement rather than the generic task-list
 * visibility predicate: projectless, owned, or assigned cross-project tickets
 * have no project board doorway and must not appear in this search. The
 * readable callback runs during the keyset walk, so a restricted run cannot
 * make a short page, an inaccessible title, or a false next-page signal.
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
        select: { id: true, isDefault: true, projectId: true },
      })
    : null
  if (filters.boardId && !board) return EMPTY_PAGE

  const text = filters.text?.trim()
  const unmapped = filters.unmappedAssignee?.trim()
  const filterKey = cursorFilterKey(filters, options.projectIds)
  const decodedKeysetCursor = decodeKeysetCursor(filters.cursor)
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
      ) throw new TicketSearchCursorError('Invalid task search cursor')
      cursor = {
        anchorVisible: decoded.anchorVisible,
        createdAt: new Date(decoded.createdAt),
        id: decoded.id,
        inclusive: decoded.inclusive,
      }
    } catch (error) {
      if (error instanceof TicketSearchCursorError) throw error
      throw new TicketSearchCursorError('Invalid task search cursor')
    }
  }
  if (filters.cursor && !cursor) throw new TicketSearchCursorError('Invalid task search cursor')
  const direction = filters.direction ?? 'forward'
  const limit = Math.min(filters.limit ?? TICKET_SEARCH_LIMIT, TICKET_SEARCH_MAX_LIMIT)
  const compare = direction === 'backward' ? 'gt' : 'lt'
  const order = direction === 'backward' ? 'asc' : 'desc'
  const readable: ProjectTaskRecord[] = []
  let scanCursor = cursor
  let scanned = 0
  let exhausted = false
  let lastScanned: { createdAt: Date; id: string } | undefined

  while (readable.length <= limit && scanned < TICKET_SEARCH_SCAN_LIMIT) {
    const take = Math.min(limit + 1, TICKET_SEARCH_SCAN_LIMIT - scanned)
    const idCompare = direction === 'backward'
      ? scanCursor?.inclusive ? 'gte' : 'gt'
      : scanCursor?.inclusive ? 'lte' : 'lt'
    const cursorWhere: Prisma.TaskWhereInput | undefined = scanCursor
      ? {
          OR: [
            { updatedAt: { [compare]: scanCursor.createdAt } },
            { updatedAt: scanCursor.createdAt, id: { [idCompare]: scanCursor.id } },
          ],
        }
      : undefined
    const tasks = await prisma.task.findMany({
      where: {
        organizationId,
        projectId: { not: null },
        // Channel-root projects back standalone/internal conversations. They
        // deliberately have no project-board surface for a human search row.
        project: { channelRoot: false },
        ...(filters.status ? { status: filters.status } : {}),
        ...(filters.priority ? { priority: filters.priority } : {}),
        ...(filters.assigneeUserId ? { assigneeUserId: filters.assigneeUserId } : {}),
        ...(filters.assigneeAgentId ? { assigneeAgentId: filters.assigneeAgentId } : {}),
        ...(filters.unassigned
          ? { assigneeUserId: null, assigneeAgentId: null, NOT: { externalLink: UNMAPPED_LINK } }
          : {}),
        ...(filters.includeArchived ? {} : { archivedAt: null }),
        AND: [
          ...(board ? [{ projectId: board.projectId }, boardTaskPoolWhere(board)] : []),
          ...(filters.projectId ? [{ projectId: filters.projectId }] : []),
          ...(options.projectIds ? [{ projectId: { in: options.projectIds } }] : []),
          ...(text ? [textWhere(text)] : []),
          ...(unmapped ? [unmappedWhere(unmapped)] : []),
          ...hierarchyWhere(filters),
          ...(cursorWhere ? [cursorWhere] : []),
        ],
      },
      include: projectTaskInclude,
      orderBy: [{ updatedAt: order }, { id: order }],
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
    lastScanned = { createdAt: scannedTask.updatedAt, id: scannedTask.id }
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
    anchor: { createdAt: Date; id: string } | undefined,
    cursorOptions: { anchorVisible?: boolean; inclusive?: boolean } = {},
  ): string | null => {
    if (!anchor) return null
    if (!options.continuation) return encodeKeysetCursor(anchor)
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
      version: 1,
    } satisfies TicketSearchCursor)
  }
  const firstAnchor = first ? { createdAt: new Date(first.updatedAt), id: first.id } : undefined
  const lastAnchor = last ? { createdAt: new Date(last.updatedAt), id: last.id } : undefined
  const nextAnchor = hasAdjacentReadable ? lastAnchor : lastScanned
  const sameAnchor = (
    left: { createdAt: Date; id: string } | undefined,
    right: { createdAt: Date; id: string } | undefined,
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
