import type { Prisma, PrismaClient, TaskPriority, TaskStatus } from '@prisma/client'
import type { TeamViewer } from '@nessie/db'
import {
  type PaginationDirection,
  type PaginationMeta,
} from '@nessie/schemas'
import { openOpaqueCursor, sealOpaqueCursor } from '@nessie/runtime'

import { resolveLinearBoardProjection } from './linear-board-projection.js'
import { mapProjectTask, projectTaskInclude, type ProjectTaskRecord } from './project-task-records.js'
import {
  searchProjectTaskPage, searchSafeTaskRunAdmission,
} from './project-task-search-query.js'
import { isUuid } from './task-access.js'
import {
  cursorFilterKey, parseCursor, searchAnchor, decodeSearchAnchor, encodeSearchAnchor,
  type SearchAnchor, type TicketSearchCursor,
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
  /** A delegated channel also limits which project's aggregate boards may be consulted. */
  boardProjectId?: string
  /** The selected team: required for run-derived ticket admission in the shared matcher. */
  teamId?: string
  /** Who is searching: a guest of the team finds only tickets from their projects' rooms. */
  viewer: TeamViewer
  /**
   * Admission for a run-derived ticket row `t`, composed into the keyset query
   * before ORDER BY and take. Defaults to `searchSafeTaskRunAdmission(teamId, viewer)`;
   * `ticketEpicLines` passes its reader's room-membership rule so a private
   * room's child tickets stay visible to a member who may read them.
   */
  runAdmission?: (task: Prisma.Sql) => Prisma.Sql
  /** Run-derived records pass the caller's canonical disclosure decision here. */
  isReadable: (task: ProjectTaskRecord) => Promise<boolean>
  /**
   * Human paging binds a hidden-candidate continuation to this exact viewer.
   * `credentialId` also binds it to the agent credential that issued it, so
   * another credential of the same person cannot continue it.
   */
  continuation?: { secret: string; userId: string; credentialId?: string }
  /**
   * `'any'` (agent tools and MCP) matches a ticket on any query word and leads
   * with distinct-word coverage before the keyset order; `'all'` (the default,
   * for a picker the person types into) requires every word.
   */
  textMode?: 'any' | 'all'
}

export class TicketSearchCursorError extends Error {}

const TICKET_SEARCH_SCAN_LIMIT = 200
const TICKET_SEARCH_CURSOR_PREFIX = 'tsc1.'
const TICKET_SEARCH_CURSOR_KEY_PURPOSE = 'nessie.ticket-search-cursor.v1\0'
const TICKET_SEARCH_CURSOR_TTL_MS = 10 * 60 * 1000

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
 * have no project board doorway and must not appear in this search. Run-derived
 * ticket admission sits inside the keyset query's `WHERE` before ORDER BY and
 * take (`searchProjectTaskPage`), so a hidden run's ticket never spends the scan
 * budget or advances the cursor. The readable callback then re-authorises each
 * returned candidate during the walk, so a basis-bearing row cannot make an
 * inaccessible title or a false next-page signal.
 *
 * Text narrows to the tickets the shared matcher admits inside its own query,
 * so a hidden ticket never reaches the walk or spends its scan budget. In
 * `'any'` mode (`textMode`) the matches lead with distinct-word coverage before
 * the keyset order, and the sealed cursor binds that coverage as well.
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
        where: { id: filters.boardId, organizationId, projectId: options.boardProjectId },
        select: { id: true, isDefault: true, projectId: true, managedSourceId: true },
      })
    : null
  if (filters.boardId && !board) return EMPTY_PAGE
  const managed = board?.managedSourceId
    ? await resolveLinearBoardProjection(prisma, board.id, options.projectIds)
    : null

  const text = filters.text?.trim()
  const textMode = options.textMode ?? 'all'
  const unmapped = filters.unmappedAssignee?.trim()
  const filterKey = cursorFilterKey(filters, options.projectIds, textMode)
  const parentOrder = Boolean(filters.parentTaskId && filters.parentTaskId !== 'none')
  const coverageOrder = Boolean(text && textMode === 'any')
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
        ...(decoded.coverage !== undefined ? { coverage: decoded.coverage } : {}),
      }
    } catch (error) {
      if (error instanceof TicketSearchCursorError) throw error
      throw new TicketSearchCursorError('Invalid task search cursor')
    }
  }
  if (cursor && parentOrder && cursor.parentPosition === undefined) throw new TicketSearchCursorError('Invalid epic order cursor')
  if (cursor && coverageOrder !== Number.isSafeInteger(cursor.coverage)) throw new TicketSearchCursorError('Invalid task search cursor')
  if (filters.cursor && !cursor) throw new TicketSearchCursorError('Invalid task search cursor')
  if (text && !options.projectIds) throw new Error('A ticket text search needs the projects it may read')
  const textMatches = text && options.projectIds
    ? await listTicketTextMatches(prisma, {
        organizationId,
        teamId: options.teamId ?? '',
        viewer: options.viewer,
        projectIds: options.projectIds,
        includeArchived: Boolean(filters.includeArchived || managed),
      }, text, textMode)
    : null
  const coverageById = coverageOrder && textMatches
    ? new Map(textMatches.map((match) => [match.id, match.coverage]))
    : null
  const direction = filters.direction ?? 'forward'
  const limit = Math.min(filters.limit ?? TICKET_SEARCH_LIMIT, TICKET_SEARCH_MAX_LIMIT)
  const readable: ProjectTaskRecord[] = []
  let scanCursor = cursor
  let scanned = 0
  let exhausted = false
  let lastScanned: SearchAnchor | undefined

  const runAdmission = options.runAdmission ?? searchSafeTaskRunAdmission(options.teamId, options.viewer)
  while (readable.length <= limit && scanned < TICKET_SEARCH_SCAN_LIMIT) {
    const take = Math.min(limit + 1, TICKET_SEARCH_SCAN_LIMIT - scanned)
    const keys = await searchProjectTaskPage(prisma, {
      organizationId,
      ...(options.projectIds ? { projectIds: options.projectIds } : {}),
      ...(board ? { board } : {}),
      ...(managed ? { managed } : {}),
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.priority ? { priority: filters.priority } : {}),
      ...(filters.assigneeAgentId ? { assigneeAgentId: filters.assigneeAgentId } : {}),
      ...(filters.assigneeUserId ? { assigneeUserId: filters.assigneeUserId } : {}),
      ...(filters.unassigned ? { unassigned: true } : {}),
      ...(filters.includeArchived ? { includeArchived: true } : {}),
      ...(filters.projectId ? { projectId: filters.projectId } : {}),
      ...(textMatches ? { textMatches } : {}),
      ...(coverageOrder ? { coverageOrder } : {}),
      ...(unmapped ? { unmappedAssignee: unmapped } : {}),
      ...(filters.typeId ? { typeId: filters.typeId } : {}),
      ...(filters.isEpic !== undefined ? { isEpic: filters.isEpic } : {}),
      ...(filters.parentTaskId ? { parentTaskId: filters.parentTaskId } : {}),
      runAdmission,
      parentOrder,
      direction,
      cursor: scanCursor,
      take,
    })
    scanned += keys.length
    if (keys.length < take) exhausted = true
    const rows = keys.length > 0
      ? await prisma.task.findMany({
          where: { id: { in: keys.map((key) => key.id) } },
          include: projectTaskInclude,
        })
      : []
    const byId = new Map(rows.map((row) => [row.id, row]))
    const candidates = keys.flatMap((key) => {
      const row = byId.get(key.id)
      return row ? [mapProjectTask(row)] : []
    })
    const permitted = await Promise.all(candidates.map((task) => options.isReadable(task)))
    for (const [index, task] of candidates.entries()) {
      if (permitted[index]) readable.push(task)
      if (readable.length > limit) break
    }
    if (readable.length > limit || exhausted || keys.length === 0) break
    const scannedKey = keys.at(-1)
    if (!scannedKey) break
    lastScanned = {
      id: scannedKey.id,
      createdAt: new Date(scannedKey.updated_at),
      parentPosition: scannedKey.parent_position,
      ...(coverageById ? { coverage: coverageById.get(scannedKey.id) ?? 0 } : {}),
    }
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
    if (!options.continuation) return encodeSearchAnchor(anchor, parentOrder, coverageOrder)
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
      ...(coverageOrder ? { coverage: anchor.coverage ?? null } : {}),
      version: 1,
    } satisfies TicketSearchCursor)
  }
  const firstAnchor = first ? searchAnchor(first, coverageById?.get(first.id)) : undefined
  const lastAnchor = last ? searchAnchor(last, coverageById?.get(last.id)) : undefined
  const nextAnchor = hasAdjacentReadable ? lastAnchor : lastScanned
  const sameAnchor = (
    left: SearchAnchor | undefined,
    right: SearchAnchor | undefined,
  ): boolean => Boolean(left && right && left.id === right.id && left.createdAt.getTime() === right.createdAt.getTime()
    && (!coverageOrder || left.coverage === right.coverage))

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

/**
 * `remoteAssigneeDisplay` is written only when no identity link resolved
 * (`board-source-apply.ts`), so "has a display name" is the durable test for
 * unmapped, and it is the same one the board card and its filter use.
 */
const UNMAPPED_LINK: Prisma.TaskExternalLinkWhereInput = {
  remoteAssigneeDisplay: { not: null },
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
  options: {
    projectId?: string
    projectIds?: readonly string[]
    onProject?: (projectId: string) => void
  } = {},
): Promise<UnmappedTicketPerson[]> => {
  if (options.projectIds !== undefined && options.projectIds.length === 0) {
    return []
  }
  const projectFilter: Prisma.TaskWhereInput =
    options.projectIds !== undefined
      ? { projectId: { in: [...options.projectIds] } }
      : options.projectId
        ? { projectId: options.projectId }
        : {}
  const links = await prisma.taskExternalLink.findMany({
    where: {
      organizationId,
      ...UNMAPPED_LINK,
      task: {
        archivedAt: null,
        project: { deletedAt: null },
        ...projectFilter,
      },
    },
    select: {
      remoteAssigneeExternalId: true,
      remoteAssigneeDisplay: true,
      source: { select: { provider: true } },
      task: { select: { projectId: true } },
    },
  })

  const people = new Map<string, UnmappedTicketPerson>()
  for (const link of links) {
    const displayName = link.remoteAssigneeDisplay
    if (!displayName) continue
    if (link.task.projectId) options.onProject?.(link.task.projectId)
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
