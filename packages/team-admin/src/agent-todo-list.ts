import { Prisma, type PrismaClient } from '@prisma/client'
import {
  buildPage,
  decodeKeysetCursor,
  resolvePageLimit,
  AgentTodoListPaginationMetaSchema,
  type AgentTodoListItem,
  type AgentTodoListPaginationMeta,
  type PaginationDirection,
} from '@nessie/schemas'

import { agentTodoInventoryWhere, type AgentTodoScope } from './agent-todo-scope.js'
import { filterAgentTodoThreadLinks } from './agent-todo-instances.js'
import {
  agentTodoWithOrderedSteps,
  mapAgentTodoTemplateRecord,
} from './agent-todo-records.js'
import type { AgentVisibilityScope } from './agent-record.js'

type PrismaLike = PrismaClient | Prisma.TransactionClient

type Identity = AgentTodoScope & {
  agentId: string
  organizationId: string
}

type Cursor = { createdAt: Date; id: string; kind: 'todo' | 'template' }

const decodeTodoListCursor = (value: string | undefined): Cursor | null => {
  const decoded = decodeKeysetCursor(value)
  if (!decoded) return null
  const separator = decoded.id.indexOf(':')
  if (separator < 1) return null
  const kind = decoded.id.slice(0, separator)
  if (kind !== 'todo' && kind !== 'template') return null
  const id = decoded.id.slice(separator + 1)
  return id ? { ...decoded, id, kind } : null
}

const kindComesAfter = (kind: Cursor['kind'], boundary: Cursor['kind']): boolean =>
  kind === 'template' && boundary === 'todo'

const kindComesBefore = (kind: Cursor['kind'], boundary: Cursor['kind']): boolean =>
  kind === 'todo' && boundary === 'template'

const keysetWhere = <T extends Prisma.AgentTodoWhereInput | Prisma.AgentTodoTemplateWhereInput>(
  kind: Cursor['kind'],
  cursor: Cursor | null,
  direction: PaginationDirection,
): T => {
  if (!cursor) return {} as T
  const after = direction === 'forward'
  const timeOperator = after ? 'lt' : 'gt'
  const idOperator = after ? 'gt' : 'lt'
  const sameIdKindMatches = after
    ? kindComesAfter(kind, cursor.kind)
    : kindComesBefore(kind, cursor.kind)
  return {
    OR: [
      { createdAt: { [timeOperator]: cursor.createdAt } },
      { createdAt: cursor.createdAt, id: { [idOperator]: cursor.id } },
      ...(sameIdKindMatches
        ? [{ createdAt: cursor.createdAt, id: cursor.id }]
        : []),
    ],
  } as T
}

const compareItems = (left: AgentTodoListItem, right: AgentTodoListItem): number => {
  const leftRecord = left.kind === 'todo' ? left.todo : left.template
  const rightRecord = right.kind === 'todo' ? right.todo : right.template
  const dateDifference = Date.parse(rightRecord.createdAt) - Date.parse(leftRecord.createdAt)
  if (dateDifference !== 0) return dateDifference
  const idDifference = leftRecord.id.localeCompare(rightRecord.id)
  if (idDifference !== 0) return idDifference
  return left.kind === right.kind ? 0 : left.kind === 'todo' ? -1 : 1
}

const cursorRow = (item: AgentTodoListItem) => {
  const record = item.kind === 'todo' ? item.todo : item.template
  return { createdAt: new Date(record.createdAt), id: `${item.kind}:${record.id}` }
}

/**
 * Read the unified catalogue with a keyset page on each source table, then
 * merge at most two pages. Counts use the same agent and personal scope as
 * the row queries; template history includes archived records by design.
 */
export const listAgentTodoItems = async (
  prisma: PrismaLike,
  input: Identity & {
    visiblePrincipalUserId?: string | null
    cursor?: string
    direction?: PaginationDirection
    limit: number
    /** The viewer's agent reach inside their selected team. */
    visibility?: AgentVisibilityScope & { teamId: string }
  },
): Promise<{ data: AgentTodoListItem[]; meta: AgentTodoListPaginationMeta }> => {
  const limit = resolvePageLimit(input.limit)
  const direction = input.direction ?? 'forward'
  const cursor = decodeTodoListCursor(input.cursor)
  const common = {
    agentId: input.agentId,
    organizationId: input.organizationId,
    ...agentTodoInventoryWhere(input),
  }
  const todoWhere = {
    ...common,
    ...keysetWhere<Prisma.AgentTodoWhereInput>('todo', cursor, direction),
  } satisfies Prisma.AgentTodoWhereInput
  const templateWhere = {
    ...common,
    ...keysetWhere<Prisma.AgentTodoTemplateWhereInput>('template', cursor, direction),
  } satisfies Prisma.AgentTodoTemplateWhereInput
  const orderBy = direction === 'backward'
    ? [{ createdAt: 'asc' as const }, { id: 'desc' as const }]
    : [{ createdAt: 'desc' as const }, { id: 'asc' as const }]

  const [todoRows, templateRows, todoCount, templateCount] = await Promise.all([
    prisma.agentTodo.findMany({
      include: agentTodoWithOrderedSteps,
      orderBy,
      take: limit + 1,
      where: todoWhere,
    }),
    prisma.agentTodoTemplate.findMany({ orderBy, take: limit + 1, where: templateWhere }),
    prisma.agentTodo.count({ where: { ...common } }),
    prisma.agentTodoTemplate.count({ where: { ...common } }),
  ])

  const todos = await filterAgentTodoThreadLinks(prisma, todoRows, input.visibility)
  const canonicalCandidates: AgentTodoListItem[] = [
    ...todos.map((todo) => ({ kind: 'todo' as const, todo })),
    ...templateRows.map((row) => ({ kind: 'template' as const, template: mapAgentTodoTemplateRecord(row) })),
  ].sort(compareItems)
  const candidates = direction === 'backward'
    ? [...canonicalCandidates].reverse()
    : canonicalCandidates
  const itemsByCursor = new Map(candidates.map((item) => [cursorRow(item).id, item]))
  const page = buildPage({
    direction,
    hasCursor: cursor !== null,
    limit,
    rows: candidates.map(cursorRow),
    total: todoCount + templateCount,
  })
  const data = page.data.flatMap((row) => {
    const item = itemsByCursor.get(row.id)
    return item ? [item] : []
  })
  return { data, meta: AgentTodoListPaginationMetaSchema.parse(page.meta) }
}
