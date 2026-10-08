import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import type { ContainerDescription } from '@nessie/board-sources'
import type { LinearBoardConfig } from '@nessie/schemas'
import { linearManagedStateMapping, reconcileLinearBoardColumns } from '../src/linear-board-columns.js'
import { readLinearBoardProjection } from '../src/linear-board-projection.js'
import { linearSourceFieldMappings, rehomeLinearTaskFields } from '../src/linear-source-fields.js'
import { putLinearBoardConfiguration } from '../src/linear-board-configuration.js'
import { findBoard, createBoardColumn, updateBoardColumn, deleteBoardColumn } from '../src/board-structure.js'
import { listBoardTasks } from '../src/board-placement.js'
import { projectManagedSourceRecords } from '../src/linear-source-records.js'
import { managedColumnTargetState } from '@nessie/schemas'
import { transitionProjectTask } from '../src/project-tasks.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const workflow = (): ContainerDescription => ({ states: [
  { id: 'backlog', name: 'Backlog', suggestedCategory: 'todo' },
  { id: 'todo', name: 'Todo', suggestedCategory: 'todo' },
  ...['started', 'review', 'main', 'demo', 'insiders'].map((id) =>
    ({ id, name: id === 'started' || id === 'review' ? 'In progress' : id,
      suggestedCategory: 'in_progress' as const })),
  { id: 'stable', name: 'Stable Release', suggestedCategory: 'done' },
  { id: 'canceled', name: 'Canceled', suggestedCategory: 'archived' },
  { id: 'duplicate', name: 'Duplicate', suggestedCategory: 'archived' },
], fields: [], members: [] })

test('automatic mapping preserves exact IDs, defaults and terminal lifecycle independently of names', () => {
  const rows = linearManagedStateMapping(workflow(), [])
  assert.equal(rows.length, 10)
  assert.equal(rows.filter((row) => row.externalStateName === 'In progress').length, 2)
  assert.equal(rows.filter((row) => row.isDefaultForCategory).length, 3)
  assert.equal(rows.find((row) => row.externalStateId === 'duplicate')?.category, 'archived')
  assert.throws(() => linearManagedStateMapping({ ...workflow(), states: [...workflow().states,
    workflow().states[0]!] }, []), /WORKFLOW_INVALID/)
})

const fixture = async (db: PrismaClient) => {
  const person = await db.user.create({ data: { email: `${randomUUID()}@example.test`, displayName: 'Test owner' } })
  const org = await db.organization.create({ data: { name: 'Synthetic managed boards' } })
  const general = await db.project.create({ data: { organizationId: org.id, name: 'General' } })
  const team = await db.team.create({ data: { projectId: general.id, name: 'Synthetic team' } })
  await db.project.update({ where: { id: general.id }, data: { teamId: team.id } })
  await db.organizationMember.create({ data: { organizationId: org.id, userId: person.id } })
  await db.teamMember.create({ data: { teamId: team.id, userId: person.id } })
  const dev = await db.project.create({ data: { organizationId: org.id, teamId: team.id, name: 'Dev' } })
  const connection = await db.boardSourceConnection.create({ data: { organizationId: org.id,
    ownerUserId: person.id, provider: 'linear', externalAccountId: randomUUID() } })
  const source = await db.boardSource.create({ data: { organizationId: org.id, projectId: general.id,
    connectionId: connection.id, provider: 'linear', name: 'Synthetic source', container: { teamId: 'KM' },
    containerKey: 'KM', createdByUserId: person.id } })
  const board = (projectId: string, name: string) => db.board.create({ data: {
    organizationId: org.id, projectId, name, managedSourceId: source.id, position: 0,
  } })
  const all = await board(general.id, 'All')
  const fallback = await board(general.id, 'General')
  const engineering = await board(dev.id, 'Engineering')
  const config: LinearBoardConfig = { aggregateBoardId: all.id,
    fallback: { projectId: general.id, boardId: fallback.id }, projectIds: null,
    projectRoutes: [{ projectId: dev.id, boardId: engineering.id, externalProjectId: 'engineering',
      externalProjectName: 'Engineering', archived: false }] }
  await db.boardSource.update({ where: { id: source.id }, data: { linearBoardConfig: config } })
  return { org, person, team, general, dev, all, fallback, engineering, source, config }
}

dbTest('managed columns update idempotently, retain history and expose only authorized source placements',
  async (t) => {
    const db = new PrismaClient()
    const s = await fixture(db)
    t.after(async () => {
      await db.organization.delete({ where: { id: s.org.id } })
      await db.user.delete({ where: { id: s.person.id } }); await db.$disconnect()
    })
    const refresh = (description: ContainerDescription) => db.$transaction(async (tx) => {
      const source = await tx.boardSource.findUniqueOrThrow({ where: { id: s.source.id } })
      return reconcileLinearBoardColumns(tx, { ...source,
        stateMapping: source.stateMapping as ReturnType<typeof linearManagedStateMapping> }, s.config, description)
    })
    await refresh(workflow())
    const columns = await db.boardColumn.findMany({ where: { boardId: s.all.id }, orderBy: { position: 'asc' } })
    assert.deepEqual(columns.map((column) => column.name), workflow().states.map((state) => state.name))
    const ids = columns.map((column) => column.id)
    await refresh(workflow())
    assert.deepEqual((await db.boardColumn.findMany({ where: { boardId: s.all.id }, orderBy: { position: 'asc' } }))
      .map((column) => column.id), ids)
    const changed = workflow()
    changed.states = [{ ...changed.states[1]!, name: 'Ready' }, changed.states[0]!,
      ...changed.states.slice(2, -1), { id: 'new-state', name: 'Ready', suggestedCategory: 'todo' }]
    await refresh(changed)
    const updated = await db.boardColumn.findMany({ where: { boardId: s.all.id }, orderBy: { position: 'asc' } })
    assert.equal(updated[0]!.id, columns[1]!.id)
    assert.equal(updated[0]!.name, 'Ready')
    assert.equal(updated.find((column) => column.id === columns[9]!.id)?.sourceStateRetired, true)
    assert.equal(updated.filter((column) => column.name === 'Ready').length, 2)

    const homeColumn = await db.boardColumn.findFirstOrThrow({ where: { boardId: s.engineering.id,
      stateBindings: { array_contains: [{ sourceId: s.source.id, externalStateId: 'todo' }] } } })
    const task = await db.task.create({ data: { organizationId: s.org.id, projectId: s.dev.id,
      boardId: s.engineering.id, title: 'One mirror', status: 'inbox' } })
    await db.taskExternalLink.create({ data: { organizationId: s.org.id, taskId: task.id, sourceId: s.source.id,
      externalId: 'KM-1', externalKey: 'KM-1', externalUrl: 'https://linear.app/example/issue/KM-1',
      remoteProjectId: 'engineering', remoteProjectKnown: true, remoteStateId: 'todo' } })
    for (const [boardId, columnId] of [[s.engineering.id, homeColumn.id], [s.all.id, columns[1]!.id]]) {
      await db.taskBoardPlacement.create({ data: { taskId: task.id, boardId: boardId!, columnId: columnId!,
        sourceId: s.source.id } })
    }
    const before = await db.taskExternalLink.findUniqueOrThrow({ where: { taskId: task.id } })
    assert.deepEqual(await transitionProjectTask(db, { taskId: task.id, organizationId: s.org.id,
      actorId: s.person.id, status: 'in_progress' }), { error: 'SOURCE_MANAGED_COLUMN_REQUIRED' })
    assert.equal((await db.task.findUniqueOrThrow({ where: { id: task.id } })).status, 'inbox')
    assert.deepEqual(await db.taskExternalLink.findUniqueOrThrow({ where: { taskId: task.id } }), before)
    assert.equal(await db.taskBoardPlacement.count({ where: { taskId: task.id, sourceId: s.source.id } }), 2)
    const read = async (projectIds?: string[]) => {
      const projection = await readLinearBoardProjection(db, s.all.id, projectIds)
      return db.task.findMany({ where: projection!.where })
    }
    assert.equal((await read()).length, 0, 'All without canonical entitlement fails closed')
    assert.equal((await read([s.general.id])).length, 0, 'All alone never reveals Dev')
    assert.deepEqual((await read([s.dev.id])).map((row) => row.id), [task.id])
    const all = await findBoard(db, s.general.id, s.all.id)
    assert.ok(all)
    assert.equal((await listBoardTasks(db, all, { limit: 1, accessibleProjectIds: [s.general.id] })).tasks.length, 0)
    const visible = await listBoardTasks(db, all, { limit: 1, accessibleProjectIds: [s.dev.id] })
    assert.equal(visible.truncated, false)
    assert.equal(visible.tasks[0]?.id, task.id)
    assert.equal(visible.tasks[0]?.columnId, columns[1]!.id)
    const viewer = { organizationId: s.org.id, teamId: s.team.id, userId: s.person.id, isOrganizationAdmin: false }
    const names = async () => new Map([[s.person.id, 'Live canonical owner']])
    // Public source anchor alone never grants the Dev task count.
    await db.project.update({ where: { id: s.dev.id }, data: { visibility: 'protected' } })
    const restricted = await projectManagedSourceRecords(db, [], viewer, names, all)
    assert.equal(restricted[0]?.itemCount, 0)
    assert.equal(restricted[0]?.connectionOwnerDisplayName, 'Live canonical owner')
    assert.equal('linearBoardConfig' in restricted[0]!, false)
    await db.projectMember.create({ data: { projectId: s.dev.id, userId: s.person.id } })
    const entitled = await projectManagedSourceRecords(db, [], viewer, names, all)
    assert.equal(entitled[0]?.itemCount, 1)
    await db.project.update({ where: { id: s.general.id }, data: { visibility: 'protected' } })
    assert.deepEqual(await projectManagedSourceRecords(db, [], viewer, names, all), [],
      'an inaccessible canonical source anchor never exposes its source settings metadata')
    await db.project.update({ where: { id: s.general.id }, data: { visibility: 'public' } })

    const link = visible.tasks[0]!.externalLink!
    assert.equal(link.validStateIds?.includes('new-state'), true)
    assert.equal(link.validStateIds?.includes('duplicate'), false)
    assert.equal(managedColumnTargetState(link, all.columns.find(row => row.id === columns[1]!.id)!, s.source.id), 'todo')
    assert.equal(managedColumnTargetState(link, all.columns.find(row => row.id === columns[9]!.id)!, s.source.id), null)
    assert.equal(await createBoardColumn(db, all, { name: 'Manual', category: 'todo' }).then(row =>
      'error' in row ? row.error : 'created'), 'COLUMN_MANAGED')
    assert.deepEqual(await updateBoardColumn(db, all.id, columns[1]!.id, { name: 'Manual rename' }),
      { error: 'COLUMN_MANAGED' })
    assert.deepEqual(await deleteBoardColumn(db, all.id, columns[1]!.id), { error: 'COLUMN_MANAGED' })
    await db.task.update({ where: { id: task.id }, data: { status: 'cancelled', archivedAt: new Date() } })
    await db.taskExternalLink.update({ where: { taskId: task.id }, data: { remoteStateId: 'canceled' } })
    const canceled = await db.boardColumn.findMany({ where: {
      boardId: { in: [s.all.id, s.engineering.id] },
      stateBindings: { array_contains: [{ sourceId: s.source.id, externalStateId: 'canceled' }] } } })
    for (const column of canceled) {
      await db.taskBoardPlacement.update({ where: { taskId_boardId: { taskId: task.id, boardId: column.boardId } },
        data: { columnId: column.id } })
    }
    const terminal = await listBoardTasks(db, all, { limit: 1, accessibleProjectIds: [s.dev.id] })
    assert.equal(terminal.tasks[0]?.status, 'cancelled')
    assert.equal(terminal.tasks[0]?.columnId, canceled.find(column => column.boardId === all.id)?.id)

    await db.taskBoardPlacement.update({ where: { taskId_boardId: { taskId: task.id, boardId: s.all.id } },
      data: { sourceId: null } })
    assert.equal((await read([s.dev.id])).length, 0, 'an ordinary local pin never supplies source membership')
    await assert.rejects(db.taskBoardPlacement.create({ data: { taskId: task.id, boardId: s.fallback.id,
      columnId: (await db.boardColumn.findFirstOrThrow({ where: { boardId: s.fallback.id } })).id,
      sourceId: s.source.id } }), /Source placement does not match/)
    const foreign = await db.team.create({ data: { name: 'Another team', project: { create: {
      organizationId: s.org.id, name: 'Another team root',
    } } } })
    await db.project.update({ where: { id: s.dev.id }, data: { teamId: foreign.id } })
    assert.equal((await read([s.dev.id])).length, 0, 'a formerly authorized route cannot cross the selected team')
  })

dbTest('routing resolves custom fields in the canonical destination and retains exact values in history', async (t) => {
  const db = new PrismaClient()
  const s = await fixture(db)
  t.after(async () => {
    await db.organization.delete({ where: { id: s.org.id } })
    await db.user.delete({ where: { id: s.person.id } }); await db.$disconnect()
  })
  const field = await db.taskFieldDefinition.create({ data: { organizationId: s.org.id,
    projectId: s.general.id, name: 'Estimate', type: 'number', position: 0 } })
  const task = await db.task.create({ data: { organizationId: s.org.id, projectId: s.general.id,
    boardId: s.fallback.id, title: 'Retained identity',
    fieldValues: { [field.id]: 5, legacy: 'Retained in history' } } })
  const mappings = await db.$transaction(async tx => {
    const rows = await linearSourceFieldMappings(tx, { organizationId: s.org.id, sourceProjectId: s.general.id,
      projectId: s.dev.id,
      mappings: [{ externalKey: 'estimate', externalLabel: 'Estimate', target: `field:${field.id}` }] })
    await rehomeLinearTaskFields(tx, { taskId: task.id, sourceId: s.source.id, organizationId: s.org.id,
      fromProjectId: s.general.id, projectId: s.dev.id })
    return rows
  })
  const destinationId = mappings[0]!.target.slice('field:'.length)
  assert.notEqual(destinationId, field.id)
  assert.equal((await db.taskFieldDefinition.findUniqueOrThrow({ where: { id: destinationId } })).projectId, s.dev.id)
  assert.deepEqual((await db.task.findUniqueOrThrow({ where: { id: task.id } })).fieldValues, { [destinationId]: 5 })
  const event = await db.taskEvent.findFirstOrThrow({ where: { taskId: task.id, eventType: 'fields_rehomed' } })
  assert.deepEqual((event.payload as { previousValues: unknown }).previousValues,
    { [field.id]: 5, legacy: 'Retained in history' })
  await assert.rejects(db.$transaction(tx => linearSourceFieldMappings(tx, { organizationId: s.org.id,
    sourceProjectId: s.dev.id, projectId: s.general.id,
    mappings: [{ externalKey: 'estimate', externalLabel: 'Estimate', target: `field:${field.id}` }] })),
  /LINEAR_FIELD_TARGET_INVALID/)
  await db.taskFieldDefinition.update({ where: { id: destinationId }, data: { type: 'text' } })
  await assert.rejects(db.$transaction(tx => linearSourceFieldMappings(tx, { organizationId: s.org.id,
    sourceProjectId: s.general.id, projectId: s.dev.id,
    mappings: [{ externalKey: 'estimate', externalLabel: 'Estimate', target: `field:${field.id}` }] })),
  /LINEAR_FIELD_TARGET_CONFLICT/)
})

dbTest('setup retries reuse boards; inactive, revoked and foreign-team routes leave no writes', async t => {
  const db = new PrismaClient()
  const s = await fixture(db)
  t.after(async () => {
    await db.organization.delete({ where: { id: s.org.id } })
    await db.user.delete({ where: { id: s.person.id } }); await db.$disconnect()
  })
  await db.organizationMember.update({ where: { organizationId_userId: {
    organizationId: s.org.id, userId: s.person.id } }, data: { role: 'admin' } })
  const viewer = { organizationId: s.org.id, teamId: s.team.id, userId: s.person.id, isOrganizationAdmin: true }
  const description = { ...workflow(), projects: [{ id: 'engineering', name: 'Engineering renamed',
    state: 'started', archived: false }] }
  const body = { aggregate: { projectId: s.general.id, boardId: null, name: 'All' },
    fallback: { projectId: s.general.id, boardId: null, name: 'General' }, projectIds: null,
    projectRoutes: [{ projectId: s.dev.id, boardId: null, name: 'Engineering', externalProjectId: 'engineering' }] }
  const input = { sourceId: s.source.id, viewer, body, description,
    refreshAuthority: async () => ({ viewer, liveUserIds: new Set([s.person.id]) }) }
  const first = await putLinearBoardConfiguration(db, input)
  const second = await putLinearBoardConfiguration(db, input)
  assert.deepEqual(second, first)
  assert.equal(first.projectRoutes[0]!.externalProjectName, 'Engineering renamed')
  assert.equal(await db.board.count({ where: { managedSourceId: s.source.id } }), 3)
  assert.equal(await db.boardColumn.count({ where: { boardId: s.all.id } }), 10)
  await assert.rejects(putLinearBoardConfiguration(db, { ...input,
    refreshAuthority: async () => ({ viewer, liveUserIds: new Set<string>() }) }), /OWNER_ACCESS_REVOKED/)
  await assert.rejects(putLinearBoardConfiguration(db, { ...input, body: { ...body,
    projectRoutes: [{ ...body.projectRoutes[0]!, externalProjectId: 'completed' }] },
    description: { ...description, projects: [
      { id: 'completed', name: 'Closed project', state: 'completed', archived: false },
    ] },
  }), /PROJECT_NOT_ACTIVE/)
  const other = await db.team.create({ data: { name: 'Other team', project: { create: {
    organizationId: s.org.id, name: 'Other team root',
  } } } })
  const foreign = await db.project.create({ data: { organizationId: s.org.id, teamId: other.id, name: 'Foreign' } })
  await assert.rejects(putLinearBoardConfiguration(db, { ...input, body: { ...body,
    projectRoutes: [{ ...body.projectRoutes[0]!, projectId: foreign.id }] } }), /DESTINATION_FORBIDDEN/)
  assert.deepEqual((await db.boardSource.findUniqueOrThrow({ where: { id: s.source.id } })).linearBoardConfig, first)
  assert.equal(await db.board.count({ where: { managedSourceId: s.source.id } }), 3)

  const native = await db.board.create({ data: { organizationId: s.org.id, projectId: s.general.id,
    name: 'Native default', isDefault: true, position: 4 } })
  await assert.rejects(putLinearBoardConfiguration(db, { ...input, body: { ...body,
    aggregate: { ...body.aggregate, boardId: native.id } } }), /DESTINATION_NATIVE_DEFAULT/)
  const unchanged = await putLinearBoardConfiguration(db, input)
  assert.deepEqual(unchanged, first)
  assert.equal((await db.board.findUniqueOrThrow({ where: { id: native.id } })).managedSourceId, null)
  const ticket = await db.task.create({ data: { organizationId: s.org.id, projectId: s.general.id,
    boardId: null, title: 'Native default-home ticket' } })
  await assert.rejects(putLinearBoardConfiguration(db, { ...input, body: { ...body,
    aggregate: { ...body.aggregate, boardId: native.id } } }), /DESTINATION_HAS_NATIVE_TICKETS/)
  assert.equal((await db.board.findUniqueOrThrow({ where: { id: native.id } })).managedSourceId, null)
  assert.equal((await db.task.findUniqueOrThrow({ where: { id: ticket.id } })).boardId, null)
  const freshProject = await db.project.create({ data: { organizationId: s.org.id,
    teamId: s.team.id, name: 'New destination' } })
  const freshDefault = await db.board.create({ data: { organizationId: s.org.id, projectId: freshProject.id,
    name: 'Native default', isDefault: true, position: 0 } })
  const automatic = await putLinearBoardConfiguration(db, { ...input, body: { ...body,
    aggregate: { projectId: freshProject.id, boardId: null, name: 'All' },
    fallback: { projectId: freshProject.id, boardId: null, name: 'General' } } })
  assert.notEqual(automatic.aggregateBoardId, freshDefault.id)
  assert.notEqual(automatic.fallback.boardId, freshDefault.id)
  assert.equal((await db.board.findUniqueOrThrow({ where: { id: freshDefault.id } })).managedSourceId, null)
  assert.equal((await db.board.findUniqueOrThrow({ where: { id: freshDefault.id } })).isDefault, true)

})

dbTest('configuration checks the previous aggregate project and retries changed canonical ownership before any write',
  async t => {
    const db = new PrismaClient()
    const s = await fixture(db)
    t.after(async () => {
      await db.organization.delete({ where: { id: s.org.id } })
      await db.user.delete({ where: { id: s.person.id } }); await db.$disconnect()
    })
    const protectedProject = await db.project.create({ data: { organizationId: s.org.id, teamId: s.team.id,
      name: 'Protected destination', visibility: 'protected' } })
    const protectedBoard = await db.board.create({ data: { organizationId: s.org.id,
      projectId: protectedProject.id, name: 'Protected home', position: 0 } })
    for (const projectId of [s.general.id, s.dev.id]) {
      await db.projectMember.create({ data: { projectId, userId: s.person.id } })
    }
    const viewer = { organizationId: s.org.id, teamId: s.team.id, userId: s.person.id, isOrganizationAdmin: false }
    const body = { aggregate: { projectId: s.general.id, boardId: null, name: 'All' },
      fallback: { projectId: s.general.id, boardId: null, name: 'General' }, projectIds: null,
      projectRoutes: [{ projectId: s.dev.id, boardId: s.engineering.id,
        name: 'Engineering', externalProjectId: 'engineering' }] }
    const input = { sourceId: s.source.id, viewer, body, description: { ...workflow(),
      projects: [{ id: 'engineering', name: 'Engineering', state: 'started', archived: false }] },
    refreshAuthority: async () => ({ viewer, liveUserIds: new Set([s.person.id]) }) }
    await db.board.update({ where: { id: s.all.id }, data: { projectId: protectedProject.id } })
    await assert.rejects(putLinearBoardConfiguration(db, input), /OWNER_ACCESS_REVOKED/)
    assert.equal(await db.board.count({ where: { managedSourceId: s.source.id } }), 3)
    await db.board.update({ where: { id: s.all.id }, data: { projectId: s.general.id } })

    const task = await db.task.create({ data: { organizationId: s.org.id, projectId: s.dev.id,
      boardId: s.engineering.id, title: 'Canonical ownership changes during discovery' } })
    await db.taskExternalLink.create({ data: { organizationId: s.org.id, taskId: task.id, sourceId: s.source.id,
      externalId: 'race', externalKey: 'KM-2', externalUrl: 'https://linear.app/example/issue/KM-2' } })
    let changed = false
    const reader = db.$extends({ query: { taskExternalLink: { async findMany({ args, query }) {
      const rows = await query(args)
      if (!changed && args.select?.task) {
        changed = true
        await db.task.update({ where: { id: task.id }, data: {
          projectId: protectedProject.id, boardId: protectedBoard.id,
        } })
      }
      return rows
    } } } })
    await assert.rejects(putLinearBoardConfiguration(reader as unknown as PrismaClient, input), /DESTINATION_FORBIDDEN/)
    assert.equal(changed, true)
    assert.equal((await db.task.findUniqueOrThrow({ where: { id: task.id } })).projectId, protectedProject.id)
    const stored = await db.boardSource.findUniqueOrThrow({ where: { id: s.source.id } })
    assert.deepEqual(stored.linearBoardConfig, s.config)
  })
