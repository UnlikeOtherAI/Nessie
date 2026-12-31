import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient, TaskPriority, TaskStatus } from '@prisma/client'

import { moveTaskToColumn } from '../src/services/tasks.js'

const organizationId = '00000000-0000-4000-8000-000000000001'
const projectId = '00000000-0000-4000-8000-000000000002'
const taskId = '00000000-0000-4000-8000-000000000003'
const actorId = '00000000-0000-4000-8000-000000000004'
const existingAssigneeId = '00000000-0000-4000-8000-000000000005'
const boardId = '00000000-0000-4000-8000-00000000000a'
const todoColumnId = '00000000-0000-4000-8000-000000000010'
const inProgressColumnId = '00000000-0000-4000-8000-000000000011'

type TaskFixture = {
  id: string
  organizationId: string
  projectId: string | null
  boardId: string | null
  iterationId: string | null
  storyPoints: number | null
  agentId: string | null
  parentTaskId: string | null
  parentPosition: number | null
  typeId: string | null
  runId: string | null
  status: TaskStatus
  priority: TaskPriority
  dueDate: Date | null
  archivedAt: Date | null
  title: string | null
  purpose: string | null
  detail: string | null
  assignmentRevision: number
  assignmentTriggerIds: string[]
  assigneeUserId: string | null
  assigneeAgentId: string | null
  ownerUserId: string | null
  createdByUserId: string | null
  createdAt: Date
  updatedAt: Date
}

type TaskEventFixture = {
  taskId: string
  eventType: string
  payload: unknown
}

type ColumnFixture = {
  id: string
  category: 'todo' | 'in_progress' | 'review' | 'done'
  position: number
}

type PlacementFixture = { taskId: string; boardId: string; columnId: string; position: number }

const makeTask = (overrides: Partial<TaskFixture> = {}): TaskFixture => ({
  id: taskId,
  organizationId,
  projectId,
  boardId,
  iterationId: null,
  storyPoints: null,
  agentId: null,
  parentTaskId: null,
  parentPosition: null,
  typeId: null,
  runId: null,
  status: 'inbox',
  priority: 'medium',
  dueDate: null,
  archivedAt: null,
  title: 'Write implementation notes',
  purpose: 'Document the behavior',
  detail: null,
  assignmentRevision: 0,
  assignmentTriggerIds: [],
  assigneeUserId: null,
  assigneeAgentId: null,
  ownerUserId: null,
  createdByUserId: actorId,
  createdAt: new Date('2026-06-15T08:00:00.000Z'),
  updatedAt: new Date('2026-06-15T08:00:00.000Z'),
  ...overrides,
})

const hydrateTask = (task: TaskFixture) => ({
  ...task,
  assignee: task.assigneeUserId
    ? { displayName: task.assigneeUserId === actorId ? 'Current User' : 'Assigned User' }
    : null,
  assigneeAgent: null,
  owner: null,
  labels: [],
  type: null,
  _count: { comments: 0 },
})

/**
 * A move now writes a `TaskBoardPlacement` rather than a column id on the task,
 * so the fake models the board, its columns and the placement table — the
 * queries the code makes, not the ones it used to make.
 */
const makePrisma = (
  task: TaskFixture,
  columns: ColumnFixture[],
  siblings: TaskFixture[] = [],
  managedSourceId: string | null = null,
) => {
  const events: TaskEventFixture[] = []
  const placements: PlacementFixture[] = []
  const tasks = [task, ...siblings]

  const updateTask = (data: Partial<TaskFixture>) => {
    if (data.status !== undefined) task.status = data.status
    if (data.assigneeUserId !== undefined) task.assigneeUserId = data.assigneeUserId
    if (data.assigneeAgentId !== undefined) task.assigneeAgentId = data.assigneeAgentId
  }

  const tx = {
    task: {
      findFirst: async ({ where }: { where: { id: string; organizationId?: string } }) =>
        where.id === task.id &&
        (!where.organizationId || where.organizationId === task.organizationId)
          ? hydrateTask(task)
          : null,
      findUnique: async ({ where }: { where: { id: string } }) =>
        where.id === task.id ? hydrateTask(task) : null,
      findMany: async () => tasks.map(hydrateTask),
      update: async ({ data }: {
        data: Omit<Partial<TaskFixture>, 'assignmentRevision'> & { assignmentRevision?: { increment: number } }
      }) => {
        const { assignmentRevision, ...changes } = data
        updateTask(changes)
        if (assignmentRevision) task.assignmentRevision += assignmentRevision.increment
        if (changes.assignmentTriggerIds) task.assignmentTriggerIds = changes.assignmentTriggerIds
        return hydrateTask(task)
      },
      updateMany: async ({
        data,
        where,
      }: {
        data: Partial<TaskFixture>
        where: { id: string; organizationId: string; status: TaskStatus }
      }) => {
        if (
          where.id !== task.id ||
          where.organizationId !== task.organizationId ||
          where.status !== task.status
        ) {
          return { count: 0 }
        }
        updateTask(data)
        return { count: 1 }
      },
    },
    // The home board and its pin: where the ticket rendered before the move,
    // for the `column_entered` event every column change writes.
    board: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        where.id === boardId ? { id: boardId, managedSourceId } : null,
      findFirst: async () => ({ id: boardId, projectId, organizationId, isDefault: true, columns }),
      findMany: async ({ where }: { where: { id: { in: string[] }; projectId: string; organizationId: string } }) =>
        where.id.in.includes(boardId) && where.projectId === projectId && where.organizationId === organizationId
          ? [{ id: boardId, isDefault: true }] : [],
    },
    // No ticket trigger in this project, so no event enqueues a dispatch.
    agentTrigger: { findFirst: async () => null, findMany: async () => [] },
    // No agent is working the ticket, so entering a column tears nothing down
    // — after taking the ticket's work lock, which this fake grants at once.
    agentTicketWork: { findMany: async () => [] },
    // The move locks the ticket's row and reads the board it is on (its home
    // board is `board.findFirst` above, so it never changes board here); every
    // other raw read is a lock this fake grants at once.
    $queryRaw: async (query: TemplateStringsArray | { strings: readonly string[] }) => {
      const sql = ('raw' in query ? [...query] : [...query.strings]).join('?')
      return /FROM tasks WHERE id/.test(sql) ? [{ project_id: task.projectId, board_id: task.boardId }] : []
    },
    taskBoardPlacement: {
      findMany: async () => placements,
      findUnique: async ({ where }: { where: { taskId_boardId: { taskId: string; boardId: string } } }) =>
        placements.find(
          (placement) =>
            placement.taskId === where.taskId_boardId.taskId
            && placement.boardId === where.taskId_boardId.boardId,
        ) ?? null,
      upsert: async ({
        where,
        create,
        update,
      }: {
        where: { taskId_boardId: { taskId: string; boardId: string } }
        create: PlacementFixture
        update: { columnId: string; position: number }
      }) => {
        const existing = placements.find(
          (placement) =>
            placement.taskId === where.taskId_boardId.taskId &&
            placement.boardId === where.taskId_boardId.boardId,
        )
        if (existing) Object.assign(existing, update)
        else placements.push({ ...create })
        return existing ?? placements[placements.length - 1]
      },
      // The stale-placement sweep: everything on *other* boards whose column
      // no longer matches the task's category.
      deleteMany: async () => ({ count: 0 }),
    },
    taskEvent: {
      create: async ({ data }: { data: TaskEventFixture }) => {
        events.push(data)
        return { id: `event-${events.length}`, ...data }
      },
    },
    $executeRaw: async (
      _strings: TemplateStringsArray,
      values: { values?: unknown[] },
    ) => {
      const parameters = values.values ?? []
      // `now()` is expressed in SQL, so each VALUES row contributes four
      // bound parameters, not five.
      for (let index = 0; index < parameters.length; index += 4) {
        const [taskId, placementBoardId, columnId, position] = parameters.slice(index, index + 4)
        const existing = placements.find(
          (placement) => placement.taskId === taskId && placement.boardId === placementBoardId,
        )
        if (existing) {
          existing.columnId = columnId as string
          existing.position = position as number
        } else {
          placements.push({
            taskId: taskId as string,
            boardId: placementBoardId as string,
            columnId: columnId as string,
            position: position as number,
          })
        }
      }
      return 1
    },
  }

  const prisma = {
    task: tx.task,
    // The move asks the ticket's home board before any write — an epic that
    // holds tickets stays on its board — and it is this board here.
    board: tx.board,
    // These tasks are native, so the write-back path finds no link and returns
    // before it reaches a provider. The fake models the query rather than
    // omitting it: an unmodelled delegate is `undefined` at call time, not a
    // type error.
    taskExternalLink: { findUnique: async () => null },
    boardColumn: {
      findFirst: async ({
        where,
      }: {
        where: { id: string; organizationId: string }
      }) => {
        const column = columns.find((candidate) => candidate.id === where.id)
        if (!column || where.organizationId !== organizationId) return null
        return {
          id: column.id,
          category: column.category,
          board: { id: boardId, projectId, organizationId, isDefault: true, managedSourceId, columns },
        }
      },
    },
    $transaction: async <T>(callback: (client: typeof tx) => Promise<T>) => callback(tx),
  } as unknown as PrismaClient

  return { events, placements, prisma }
}

const inProgressBoard: ColumnFixture[] = [
  { id: todoColumnId, category: 'todo', position: 0 },
  { id: inProgressColumnId, category: 'in_progress', position: 1 },
]

test('moveTaskToColumn auto-assigns an unassigned task moved into In Progress', async () => {
  const task = makeTask()
  const { events, placements, prisma } = makePrisma(task, inProgressBoard)

  const result = await moveTaskToColumn(prisma, {
    actorId,
    columnId: inProgressColumnId,
    organizationId,
    position: 0,
    taskId,
  })

  assert.equal('error' in result, false)
  assert.equal(result.assigneeUserId, actorId)
  assert.equal(result.assigneeAgentId, null)
  assert.equal(result.assigneeName, 'Current User')
  assert.equal(result.status, 'in_progress')
  // The placement is where the column now lives — the task carries no column.
  assert.deepEqual(placements, [
    { taskId, boardId, columnId: inProgressColumnId, position: 0 },
  ])
  assert.deepEqual(
    events.map((event) => event.eventType),
    ['status_changed', 'assigned', 'column_entered'],
  )
  assert.deepEqual(events[1]?.payload, {
    by: actorId,
    // No authenticated door was named, so the change is the platform's and
    // can start no agent's work.
    origin: { kind: 'system' },
    assigneeUserId: actorId,
    assigneeAgentId: null,
    reason: 'moved_to_in_progress',
    assignmentRevision: 1,
    assignmentTriggerIds: [],
  })
})

test('moveTaskToColumn keeps an existing assignee when moved into In Progress', async () => {
  const task = makeTask({ assigneeUserId: existingAssigneeId })
  const { events, prisma } = makePrisma(task, inProgressBoard)

  const result = await moveTaskToColumn(prisma, {
    actorId,
    columnId: inProgressColumnId,
    organizationId,
    position: 0,
    taskId,
  })

  assert.equal('error' in result, false)
  assert.equal(result.assigneeUserId, existingAssigneeId)
  assert.equal(result.status, 'in_progress')
  assert.deepEqual(
    events.map((event) => event.eventType),
    ['status_changed', 'column_entered'],
  )
  assert.deepEqual(events[1]?.payload, {
    by: actorId,
    origin: { kind: 'system' },
    fromColumnId: todoColumnId,
    toColumnId: inProgressColumnId,
  })
})

// The column names its board and the board names its project, so a column id
// the project's boards do not contain is a 404 — never a cross-project move.
// The project scoping itself is proven against a real database in
// `packages/team-admin/test/board-placement.test.ts`; a hand-built fake cannot
// disagree with the `where` the caller passed it.
test('an unknown column id is refused and writes no placement', async () => {
  const task = makeTask()
  const { placements, prisma } = makePrisma(task, inProgressBoard)

  const result = await moveTaskToColumn(prisma, {
    actorId,
    columnId: '00000000-0000-4000-8000-0000000000ff',
    organizationId,
    taskId,
  })

  assert.deepEqual(result, { error: 'COLUMN_NOT_FOUND' })
  assert.deepEqual(placements, [])
})

test('an omitted position appends after cards already in the destination column', async () => {
  const task = makeTask({ boardId, status: 'inbox' })
  const existingCard = makeTask({
    boardId,
    id: '00000000-0000-4000-8000-000000000006',
    status: 'inbox',
  })
  const { placements, prisma } = makePrisma(task, inProgressBoard, [existingCard])
  placements.push({ taskId: existingCard.id, boardId, columnId: todoColumnId, position: 0 })

  const result = await moveTaskToColumn(prisma, {
    actorId,
    columnId: todoColumnId,
    organizationId,
    taskId,
  })

  assert.equal('error' in result, false)
  assert.deepEqual(placements, [
    { taskId: existingCard.id, boardId, columnId: todoColumnId, position: 0 },
    { taskId, boardId, columnId: todoColumnId, position: 1 },
  ])
})


test('a native ticket cannot enter a provider-managed column and creates no status or placement changes', async () => {
  const task = makeTask()
  const { events, placements, prisma } = makePrisma(task, inProgressBoard, [], 'managed-source')
  assert.deepEqual(await moveTaskToColumn(prisma, { actorId, columnId: inProgressColumnId,
    organizationId, taskId }), { error: 'COLUMN_NOT_FOUND' })
  assert.equal(task.status, 'inbox')
  assert.equal(task.assigneeUserId, null)
  assert.deepEqual(events, [])
  assert.deepEqual(placements, [])
})
