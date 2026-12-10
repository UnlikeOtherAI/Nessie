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
  version: 1
}

export const cursorFilterKey = (filters: TicketSearchFilters, projectIds: string[] | undefined): string =>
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
    || cursor.version !== 1
    || Number.isNaN(new Date(cursor.createdAt).getTime())
    || !Number.isFinite(cursor.expiresAt)
  ) return null
  return cursor as TicketSearchCursor
}


export type SearchAnchor = { createdAt: Date; id: string; parentPosition?: number | null }
export const searchAnchor = (
  row: { id: string; updatedAt: Date | string; parentPosition?: number | null },
): SearchAnchor => ({
  id: row.id, createdAt: new Date(row.updatedAt), parentPosition: row.parentPosition ?? null,
})

export const encodeSearchAnchor = (anchor: SearchAnchor, parentOrder: boolean): string => parentOrder
  ? `epic-order:${Buffer.from(JSON.stringify({ ...anchor, parentPosition: anchor.parentPosition ?? null })).toString('base64url')}`
  : encodeKeysetCursor(anchor)

export const decodeSearchAnchor = (cursor: string | undefined): SearchAnchor | null => {
  if (!cursor?.startsWith('epic-order:')) return decodeKeysetCursor(cursor)
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor.slice(11), 'base64url').toString())
    if (!value || typeof value !== 'object') return null
    const row = value as Partial<{ id: string; createdAt: string; parentPosition: number | null }>
    if (typeof row.id !== 'string' || typeof row.createdAt !== 'string'
      || (row.parentPosition !== null && !Number.isSafeInteger(row.parentPosition))) return null
    const createdAt = new Date(row.createdAt)
    return Number.isNaN(createdAt.getTime()) ? null
      : { id: row.id, createdAt, parentPosition: row.parentPosition ?? null }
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
