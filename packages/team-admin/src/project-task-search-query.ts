import { Prisma, type PrismaClient, type TaskPriority, type TaskStatus } from '@prisma/client'
import type { TeamViewer } from '@nessie/db'
import type { PaginationDirection } from '@nessie/schemas'
import { searchSafeRunSql } from '@nessie/runtime'

import { linearBoardProjectionSql, type LinearBoardProjection } from './linear-board-projection.js'
import type { SearchAnchor } from './ticket-search-cursor.js'
import { uuidList, type TicketTextMatch } from './ticket-search-match.js'

/**
 * The structural ticket keyset page (`searchProjectTasks`). The run-derived
 * admission sits in the `WHERE`, before `ORDER BY` and `LIMIT`, so a hidden
 * run's ticket never spends the scan budget or advances the cursor. Cards are
 * hydrated from the selected keys by the caller with `projectTaskInclude`.
 */

export type StructuralTaskSearchQuery = {
  organizationId: string
  projectIds?: readonly string[]
  board?: { id: string; projectId: string; isDefault: boolean } | null
  managed?: LinearBoardProjection | null
  status?: TaskStatus
  priority?: TaskPriority
  assigneeAgentId?: string
  assigneeUserId?: string
  unassigned?: boolean
  includeArchived?: boolean
  projectId?: string
  textMatches?: readonly TicketTextMatch[]
  /** Lead with `tm.coverage DESC` (forward) over `textMatches`, before the keyset order. */
  coverageOrder?: boolean
  unmappedAssignee?: string
  typeId?: string | 'none'
  isEpic?: boolean
  parentTaskId?: string | 'none'
  /** Admission for a run-derived ticket row `t`; defaults to the search-safe room rule. */
  runAdmission?: (task: Prisma.Sql) => Prisma.Sql
  parentOrder: boolean
  direction: PaginationDirection
  cursor: (SearchAnchor & { inclusive: boolean }) | null
  take: number
}

export const searchSafeTaskRunAdmission = (
  teamId: string | null | undefined,
  viewer: TeamViewer,
): ((task: Prisma.Sql) => Prisma.Sql) => (task) => Prisma.sql`EXISTS (
  SELECT 1 FROM runs r
  JOIN threads th ON th.id = r.thread_id
  JOIN channels ch ON ch.id = th.channel_id
  WHERE r.id = ${task}.run_id
    AND ${searchSafeRunSql({
      run: Prisma.sql`r`,
      channel: Prisma.sql`ch`,
      organizationId: Prisma.sql`${task}.organization_id`,
      teamId,
      viewer,
    })}
)`

const keysetCursorSql = (
  parentOrder: boolean,
  coverageOrder: boolean,
  direction: PaginationDirection,
  cursor: SearchAnchor & { inclusive: boolean },
): Prisma.Sql => {
  const backward = direction === 'backward'
  const idAfter = cursor.inclusive
    ? backward ? Prisma.sql`>=` : Prisma.sql`<=`
    : backward ? Prisma.sql`>` : Prisma.sql`<`
  let keyset: Prisma.Sql
  if (!parentOrder) {
    keyset = Prisma.sql`(t.updated_at ${idAfter} ${cursor.createdAt}
      OR (t.updated_at = ${cursor.createdAt} AND t.id ${idAfter} ${cursor.id}::uuid))`
  } else {
    const rank = cursor.parentPosition ?? null
    const idBefore = cursor.inclusive
      ? backward ? Prisma.sql`<=` : Prisma.sql`>=`
      : backward ? Prisma.sql`<` : Prisma.sql`>`
    if (rank === null) {
      keyset = backward
        ? Prisma.sql`(t.parent_position IS NOT NULL OR (t.parent_position IS NULL AND t.id ${idBefore} ${cursor.id}::uuid))`
        : Prisma.sql`(t.parent_position IS NULL AND t.id ${idBefore} ${cursor.id}::uuid)`
    } else {
      keyset = backward
        ? Prisma.sql`(t.parent_position < ${rank} OR (t.parent_position = ${rank} AND t.id ${idBefore} ${cursor.id}::uuid))`
        : Prisma.sql`(t.parent_position > ${rank} OR t.parent_position IS NULL
            OR (t.parent_position = ${rank} AND t.id ${idBefore} ${cursor.id}::uuid))`
    }
  }
  if (!coverageOrder) return keyset
  const coverageAfter = backward ? Prisma.sql`>` : Prisma.sql`<`
  const coverage = cursor.coverage ?? 0
  return Prisma.sql`(tm.coverage ${coverageAfter} ${coverage}
    OR (tm.coverage = ${coverage} AND ${keyset}))`
}

export const searchProjectTaskPage = async (
  prisma: Pick<PrismaClient, '$queryRaw'>,
  input: StructuralTaskSearchQuery,
): Promise<{ id: string; updated_at: Date; parent_position: number | null }[]> => {
  const t = Prisma.sql`t`
  const clauses: Prisma.Sql[] = [
    Prisma.sql`t.organization_id = ${input.organizationId}::uuid`,
    Prisma.sql`t.project_id IS NOT NULL`,
    Prisma.sql`EXISTS (SELECT 1 FROM projects p WHERE p.id = t.project_id AND p.channel_root = false)`,
  ]
  if (input.status) clauses.push(Prisma.sql`t.status = ${input.status}::"TaskStatus"`)
  if (input.priority) clauses.push(Prisma.sql`t.priority = ${input.priority}::"TaskPriority"`)
  if (input.assigneeAgentId) clauses.push(Prisma.sql`t.assignee_agent_id = ${input.assigneeAgentId}::uuid`)
  if (input.unassigned) {
    clauses.push(Prisma.sql`t.assignee_user_id IS NULL AND t.assignee_agent_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM task_external_links tel
        WHERE tel.task_id = t.id AND tel.remote_assignee_display IS NOT NULL)`)
  }
  if (!input.includeArchived && !input.managed) clauses.push(Prisma.sql`t.archived_at IS NULL`)
  if (input.assigneeUserId) {
    clauses.push(Prisma.sql`(t.assignee_user_id = ${input.assigneeUserId}::uuid OR EXISTS (
      SELECT 1 FROM agents ag WHERE ag.id = t.assignee_agent_id
        AND ag.visibility = 'private' AND ag.owner_user_id = ${input.assigneeUserId}::uuid
    ))`)
  }
  if (input.managed) {
    clauses.push(linearBoardProjectionSql(input.managed))
  } else if (input.board) {
    clauses.push(Prisma.sql`t.project_id = ${input.board.projectId}::uuid`)
    clauses.push(input.board.isDefault
      ? Prisma.sql`(t.board_id = ${input.board.id}::uuid OR t.board_id IS NULL)`
      : Prisma.sql`t.board_id = ${input.board.id}::uuid`)
  }
  if (input.projectId && !(input.managed?.aggregate && input.projectId === input.board?.projectId)) {
    clauses.push(Prisma.sql`t.project_id = ${input.projectId}::uuid`)
  }
  if (input.projectIds) {
    clauses.push(input.projectIds.length > 0
      ? Prisma.sql`t.project_id IN (${uuidList(input.projectIds)})`
      : Prisma.sql`FALSE`)
  }
  if (input.textMatches && input.textMatches.length === 0) {
    clauses.push(Prisma.sql`FALSE`)
  } else if (input.textMatches && !input.coverageOrder) {
    clauses.push(Prisma.sql`t.id IN (${uuidList(input.textMatches.map((match) => match.id))})`)
  }
  const coverageOrder = Boolean(input.coverageOrder && input.textMatches && input.textMatches.length > 0)
  if (input.unmappedAssignee) {
    clauses.push(Prisma.sql`EXISTS (
      SELECT 1 FROM task_external_links tel
      WHERE tel.task_id = t.id AND tel.remote_assignee_display IS NOT NULL
        AND (tel.remote_assignee_external_id = ${input.unmappedAssignee}
          OR tel.remote_assignee_display ILIKE '%' || ${input.unmappedAssignee} || '%')
    )`)
  }
  if (input.typeId === 'none') clauses.push(Prisma.sql`t.type_id IS NULL`)
  else if (input.typeId) clauses.push(Prisma.sql`t.type_id = ${input.typeId}::uuid`)
  if (input.isEpic === true) {
    clauses.push(Prisma.sql`EXISTS (SELECT 1 FROM task_types tt WHERE tt.id = t.type_id AND tt.role = 'epic')`)
  } else if (input.isEpic === false) {
    clauses.push(Prisma.sql`(t.type_id IS NULL OR EXISTS (
      SELECT 1 FROM task_types tt WHERE tt.id = t.type_id AND tt.role = 'standard'
    ))`)
  }
  if (input.parentTaskId === 'none') clauses.push(Prisma.sql`t.parent_task_id IS NULL`)
  else if (input.parentTaskId) clauses.push(Prisma.sql`t.parent_task_id = ${input.parentTaskId}::uuid`)

  const admitRun = input.runAdmission ?? searchSafeTaskRunAdmission(null, null)
  clauses.push(Prisma.sql`(${t}.run_id IS NULL OR ${admitRun(t)})`)
  if (input.cursor) clauses.push(keysetCursorSql(input.parentOrder, coverageOrder, input.direction, input.cursor))

  const backward = input.direction === 'backward'
  const keysetOrder = input.parentOrder
    ? backward
      ? Prisma.sql`t.parent_position DESC NULLS FIRST, t.id DESC`
      : Prisma.sql`t.parent_position ASC NULLS LAST, t.id ASC`
    : backward
      ? Prisma.sql`t.updated_at ASC, t.id ASC`
      : Prisma.sql`t.updated_at DESC, t.id DESC`
  const orderBy = coverageOrder
    ? Prisma.sql`${backward ? Prisma.sql`tm.coverage ASC, ` : Prisma.sql`tm.coverage DESC, `}${keysetOrder}`
    : keysetOrder
  const matched = input.textMatches
  const coverageJoin = coverageOrder && matched
    ? Prisma.sql`JOIN unnest(${matched.map((match) => match.id)}::uuid[], ${matched.map((match) => match.coverage)}::int[]) AS tm(id, coverage) ON tm.id = t.id`
    : Prisma.empty

  return prisma.$queryRaw<{ id: string; updated_at: Date; parent_position: number | null }[]>(Prisma.sql`
    SELECT t.id, t.updated_at, t.parent_position
    FROM tasks t
    ${coverageJoin}
    WHERE ${Prisma.join(clauses, '\n      AND ')}
    ORDER BY ${orderBy}
    LIMIT ${input.take}`)
}
