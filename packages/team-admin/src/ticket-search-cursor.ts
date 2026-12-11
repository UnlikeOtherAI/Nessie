import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { decodeKeysetCursor, encodeKeysetCursor, type PaginationDirection } from '@nessie/schemas'
import { TICKET_SEARCH_LIMIT, TICKET_SEARCH_MAX_LIMIT, type TicketSearchFilters } from './project-task-search.js'

export type TicketSearchCursor = {
  anchorVisible: boolean
  createdAt: string
  expiresAt: number
  filterKey: string
  id: string
  inclusive: boolean
  organizationId: string
  userId: string
  /** The agent credential that issued it; absent for a person's own session. */
  credentialId?: string
  parentPosition?: number | null
  /** Distinct-word coverage when the search orders by coverage before its keyset. */
  coverage?: number | null
  version: 1
}

export const cursorFilterKey = (
  filters: TicketSearchFilters,
  projectIds: string[] | undefined,
  textMode: 'any' | 'all' = 'all',
): string =>
  createHash('sha256').update(JSON.stringify({
    assigneeAgentId: filters.assigneeAgentId ?? null,
    assigneeUserId: filters.assigneeUserId ?? null,
    boardId: filters.boardId ?? null,
    includeArchived: Boolean(filters.includeArchived),
    isEpic: filters.isEpic ?? null,
    limit: Math.min(filters.limit ?? TICKET_SEARCH_LIMIT, TICKET_SEARCH_MAX_LIMIT),
    parentTaskId: filters.parentTaskId ?? null,
    ...(filters.parentTaskId && filters.parentTaskId !== 'none' ? { order: 'parentPosition' } : {}),
    priority: filters.priority ?? null,
    projectId: filters.projectId ?? null,
    projectIds: projectIds ? [...new Set(projectIds)].sort() : null,
    status: filters.status ?? null,
    text: filters.text?.trim() ?? null,
    textMode: filters.text?.trim() ? textMode : null,
    typeId: filters.typeId ?? null,
    unmappedAssignee: filters.unmappedAssignee?.trim() ?? null,
    unassigned: Boolean(filters.unassigned),
  })).digest('base64url')

export const parseCursor = (value: unknown): TicketSearchCursor | null => {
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
    || (cursor.credentialId !== undefined && typeof cursor.credentialId !== 'string')
    || (cursor.parentPosition !== undefined && cursor.parentPosition !== null
      && !Number.isSafeInteger(cursor.parentPosition))
    || (cursor.coverage !== undefined && cursor.coverage !== null
      && (!Number.isSafeInteger(cursor.coverage) || cursor.coverage < 0))
    || cursor.version !== 1
    || Number.isNaN(new Date(cursor.createdAt).getTime())
    || !Number.isFinite(cursor.expiresAt)
  ) return null
  return cursor as TicketSearchCursor
}


export type SearchAnchor = { createdAt: Date; id: string; parentPosition?: number | null; coverage?: number | null }
export const searchAnchor = (
  row: { id: string; updatedAt: Date | string; parentPosition?: number | null },
  coverage?: number,
): SearchAnchor => ({
  id: row.id, createdAt: new Date(row.updatedAt), parentPosition: row.parentPosition ?? null,
  ...(coverage !== undefined ? { coverage } : {}),
})

export const encodeSearchAnchor = (anchor: SearchAnchor, parentOrder: boolean, coverageOrder = false): string => {
  if (coverageOrder) {
    return `coverage-order:${Buffer.from(JSON.stringify({ ...anchor, coverage: anchor.coverage ?? null })).toString('base64url')}`
  }
  return parentOrder
    ? `epic-order:${Buffer.from(JSON.stringify({ ...anchor, parentPosition: anchor.parentPosition ?? null })).toString('base64url')}`
    : encodeKeysetCursor(anchor)
}

export const decodeSearchAnchor = (cursor: string | undefined): SearchAnchor | null => {
  if (!cursor?.startsWith('epic-order:') && !cursor?.startsWith('coverage-order:')) return decodeKeysetCursor(cursor)
  const prefixLength = cursor.startsWith('epic-order:') ? 11 : 16
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor.slice(prefixLength), 'base64url').toString())
    if (!value || typeof value !== 'object') return null
    const row = value as Partial<{
      id: string; createdAt: string; parentPosition: number | null; coverage: number | null
    }>
    if (typeof row.id !== 'string' || typeof row.createdAt !== 'string'
      || (row.parentPosition !== null && row.parentPosition !== undefined && !Number.isSafeInteger(row.parentPosition))
      || (row.coverage !== undefined
        && (typeof row.coverage !== 'number' || !Number.isSafeInteger(row.coverage) || row.coverage < 0))) return null
    const createdAt = new Date(row.createdAt)
    return Number.isNaN(createdAt.getTime()) ? null
      : {
          id: row.id, createdAt, parentPosition: row.parentPosition ?? null,
          ...(row.coverage !== undefined ? { coverage: row.coverage } : {}),
        }
  } catch { return null }
}

export const searchOrder = (
  parentOrder: boolean, direction: PaginationDirection,
): Prisma.TaskOrderByWithRelationInput[] => {
  const backward = direction === 'backward'
  return parentOrder
    ? [{ parentPosition: { sort: backward ? 'desc' : 'asc', nulls: backward ? 'first' : 'last' } },
        { id: backward ? 'desc' : 'asc' }]
    : [{ updatedAt: backward ? 'asc' : 'desc' }, { id: backward ? 'asc' : 'desc' }]
}

export const searchCursorWhere = (
  parentOrder: boolean, direction: PaginationDirection,
  cursor: (SearchAnchor & { inclusive: boolean }) | null,
): Prisma.TaskWhereInput | undefined => {
  if (!cursor) return undefined
  const backward = direction === 'backward'
  const compare = (parentOrder ? !backward : backward) ? 'gt' : 'lt'
  const idCompare = cursor.inclusive ? (compare === 'gt' ? 'gte' : 'lte') : compare
  if (!parentOrder) return { OR: [
    { updatedAt: { [compare]: cursor.createdAt } },
    { updatedAt: cursor.createdAt, id: { [idCompare]: cursor.id } },
  ] }
  const rank = cursor.parentPosition ?? null
  return { OR: [
    ...(rank === null
      ? backward ? [{ parentPosition: { not: null } }] : []
      : [{ parentPosition: { [compare]: rank } }, ...(!backward ? [{ parentPosition: null }] : [])]),
    { parentPosition: rank, id: { [idCompare]: cursor.id } },
  ] }
}
