import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import type { BoardSourceAdapter, ContainerDescription, NormalisedItem } from '@nessie/board-sources'
import { BoardSourceStateMappingsSchema } from '@nessie/schemas'
import { createBoardSource } from '../src/board-source-structure.js'
import { initializeGitHubRepositoryWorkflow } from '../src/github-repository-workflow.js'
import { defaultBoardCreateData } from '../src/board-structure.js'
import { seedBoardTaskTypes } from '../src/task-types.js'
import { applyInboundItem, parseFieldMappings } from '../src/board-source-apply.js'
import { createBoardSourceWriteBack } from '../src/board-source-writeback.js'
import { moveProjectTaskToColumn } from '../src/project-task-move.js'
import { seedLocalBoardSourceAuthority } from './board-source-local-authority-fixture.js'

const run = process.env.DATABASE_URL ? test : test.skip
const description: ContainerDescription = { states: [
  { id: 'open', name: 'Open', suggestedCategory: 'todo' },
  { id: 'open:in_progress', name: 'In Progress', suggestedCategory: 'in_progress' },
  { id: 'closed:completed', name: 'Closed', suggestedCategory: 'done' },
  { id: 'closed:not_planned', name: 'Closed as not planned', suggestedCategory: 'done' },
], fields: [{ key: 'labels', label: 'Labels', type: 'multi_select' }], members: [], labels: [] }

const seed = async (p: PrismaClient) => {
  const user = await p.user.create({ data: { displayName: 'Workflow tester', email: `${randomUUID()}@example.test` } })
  const organization = await p.organization.create({ data: { name: `github-workflow-${randomUUID()}` } })
  await p.organizationMember.create({ data: { organizationId: organization.id, userId: user.id, role: 'owner' } })
  const project = await p.project.create({ data: { organizationId: organization.id, name: 'Issue workflow' } })
  const board = await p.board.create({ data: { projectId: project.id, ...defaultBoardCreateData(organization.id) } })
  await seedBoardTaskTypes(p, board)
  const connection = await p.boardSourceConnection.create({ data: { organizationId: organization.id,
    ownerUserId: user.id, provider: 'github', externalAccountId: randomUUID() } })
  const { humanAuthority } = await seedLocalBoardSourceAuthority(p, { connectionId: connection.id,
    projectId: project.id, userId: user.id, encryption: 'github-workflow-test-secret' })
  return { user, organization, project, board, connection, humanAuthority }
}
type Seed = Awaited<ReturnType<typeof seed>>
const attach = (p: PrismaClient, s: Seed) => createBoardSource(p, {
  boardId: s.board.id, projectId: s.project.id, organizationId: s.organization.id,
  connectionId: s.connection.id, provider: 'github', container: { kind: 'repository', owner: 'acme', repo: 'app' },
  containerKey: 'repo:acme/app', name: 'acme/app', createdByUserId: s.user.id,
  description, fieldTargets: { labels: 'native:labels' },
})

run('an upstream close leaves an opted-in ticket open until verified', async () => {
  const prisma = new PrismaClient()
  const state = await seed(prisma)
  try {
    const source = await attach(prisma, state)
    assert.ok('id' in source)
    const stored = await prisma.boardSource.findUniqueOrThrow({ where: { id: source.id } })
    const context = { id: source.id, organizationId: state.organization.id, projectId: state.project.id,
      provider: 'github', stateMapping: BoardSourceStateMappingsSchema.parse(source.stateMapping),
      fieldMappings: parseFieldMappings(stored.fieldMappings), identityByExternalUserId: new Map() }
    const item: NormalisedItem = { externalId: 'live_hold', externalKey: '#91', url: 'https://github.com/acme/app/issues/91',
      title: 'Live gate', description: null, stateId: 'open:in_progress', stateName: 'Open', assignee: null,
      priority: null, dueDate: null, labels: [], fields: {}, createdAt: '2026-01-01T00:00:00Z',
      updatedAt: new Date().toISOString(), archived: false, normalizationVersion: 3 }
    const created = await applyInboundItem(prisma, context, item)
    assert.ok('taskId' in created)
    await prisma.project.update({ where: { id: state.project.id }, data: { liveVerificationRequired: true } })
    await applyInboundItem(prisma, context, { ...item, stateId: 'closed:completed', stateName: 'Done' })
    assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: created.taskId } })).status, 'in_progress')
  } finally { await cleanup(prisma, state) }
})
const cleanup = async (p: PrismaClient, s: Seed) => {
  await p.organization.deleteMany({ where: { id: s.organization.id } })
  await p.user.deleteMany({ where: { id: s.user.id } })
  await p.$disconnect()
}
const columns = (p: PrismaClient, s: Seed) => p.boardColumn.findMany({ where: { boardId: s.board.id },
  orderBy: { position: 'asc' } })

run('connecting a repository creates only Open, In Progress and Closed, with write-back enabled', async () => {
  const p = new PrismaClient(); const s = await seed(p)
  try {
    const source = await attach(p, s)
    assert.ok('id' in source)
    assert.equal(source.writeMode, 'read_write')
    assert.deepEqual((await columns(p, s)).map(c => [c.name, c.category]),
      [['Open', 'todo'], ['In Progress', 'in_progress'], ['Closed', 'done']])
    assert.deepEqual(source.stateMapping.filter(row => row.category === 'done').map(row => row.externalStateId),
      ['closed:completed', 'closed:not_planned'])
    assert.equal(source.stateMapping.find(row => row.externalStateId === 'closed:completed')?.isDefaultForCategory, true)
  } finally { await cleanup(p, s) }
})

run('an existing read-only repository gains the workflow without losing tickets or changing its write mode', async () => {
  const p = new PrismaClient(); const s = await seed(p)
  try {
    const before = await columns(p, s)
    const source = await p.boardSource.create({ data: { boardId: s.board.id, projectId: s.project.id,
      organizationId: s.organization.id, connectionId: s.connection.id, provider: 'github', name: 'Legacy',
      container: { kind: 'repository', owner: 'acme', repo: 'app' }, containerKey: 'repo:acme/app',
      createdByUserId: s.user.id, stateMapping: [{ externalStateId: 'open', externalStateName: 'Open',
        category: 'todo', isDefaultForCategory: true }] } })
    const ticket = await p.task.create({ data: { organizationId: s.organization.id, projectId: s.project.id,
      boardId: s.board.id, title: 'Existing mirrored issue', status: 'inbox',
      externalLink: { create: { organizationId: s.organization.id, sourceId: source.id,
        externalId: 'I_legacy', externalKey: '#9', externalUrl: 'https://github.com/acme/app/issues/9',
        remoteStateId: 'open' } } } })
    await initializeGitHubRepositoryWorkflow(p, { ...source, description })
    assert.equal((await p.task.findUniqueOrThrow({ where: { id: ticket.id } })).status, 'inbox')
    const after = await columns(p, s)
    assert.deepEqual(after.map(c => c.name), ['Open', 'In Progress', 'Closed'])
    for (const category of ['todo', 'in_progress', 'done']) {
      assert.equal(after.find(c => c.category === category)?.id, before.find(c => c.category === category)?.id)
    }
    assert.equal((await p.boardSource.findUniqueOrThrow({ where: { id: source.id } })).writeMode, 'read_only')
    await initializeGitHubRepositoryWorkflow(p, { ...await p.boardSource.findUniqueOrThrow({ where: { id: source.id } }),
      description })
    assert.deepEqual((await columns(p, s)).map(c => c.id), after.map(c => c.id))
  } finally { await cleanup(p, s) }
})

run('connecting to a board with native work preserves its existing columns and tickets', async () => {
  const p = new PrismaClient(); const s = await seed(p)
  try {
    const before = await columns(p, s)
    const native = await p.task.create({ data: { projectId: s.project.id, organizationId: s.organization.id,
      boardId: s.board.id, title: 'Existing review', status: 'review' } })
    const source = await attach(p, s); assert.ok('id' in source)
    assert.deepEqual((await columns(p, s)).map(c => [c.id, c.name]), before.map(c => [c.id, c.name]))
    assert.equal((await p.task.findUniqueOrThrow({ where: { id: native.id } })).status, 'review')
  } finally { await cleanup(p, s) }
})

run('real board moves mirror labels and closing/reopening; upstream close retains the progress label', async () => {
  const p = new PrismaClient(); const s = await seed(p)
  try {
    const source = await attach(p, s); assert.ok('id' in source)
    const storedSource = await p.boardSource.findUniqueOrThrow({ where: { id: source.id } })
    const context = { id: source.id, organizationId: s.organization.id, projectId: s.project.id, provider: 'github',
      stateMapping: BoardSourceStateMappingsSchema.parse(source.stateMapping), fieldMappings: parseFieldMappings(storedSource.fieldMappings),
      identityByExternalUserId: new Map() }
    const issue = (stateId: string, progress = stateId === 'open:in_progress'): NormalisedItem => ({
      externalId: 'I_1', externalKey: '#1', url: 'https://github.com/acme/app/issues/1', title: 'Workflow test',
      description: null, stateId, stateName: stateId, assignee: null, priority: null, dueDate: null,
      labels: [{ id: 'bug', label: 'bug' }, ...(progress ? [{ id: 'active', label: 'in-progress' }] : [])],
      fields: {}, createdAt: '2026-01-01T00:00:00Z', updatedAt: new Date().toISOString(), archived: false,
      normalizationVersion: 3,
    })
    const imported = await applyInboundItem(p, context, { ...issue('open'), repositoryId: '14752' })
    assert.ok('taskId' in imported)
    const taskId = imported.taskId
    await applyInboundItem(p, context, { ...issue('open'), repositoryId: '99999' })
    const pinned = await p.task.findUniqueOrThrow({ where: { id: taskId } })
    assert.equal(pinned.importedSourceId, source.id)
    assert.equal(pinned.importedRepositoryId, '14752')
    const calls: string[] = []
    const writeBack = createBoardSourceWriteBack({ prisma: p, humanAuthority: s.humanAuthority,
      encryptionSecret: 'github-workflow-test-secret', resolveAdapter: () => ({
        applyChange: async (_ctx, _container, _item, change) => {
          calls.push(change.stateId!); return issue(change.stateId!)
        },
      } as BoardSourceAdapter) })
    const cols = await columns(p, s)
    const move = (category: string) => moveProjectTaskToColumn(p, { taskId, organizationId: s.organization.id,
      columnId: cols.find(c => c.category === category)!.id, actorId: s.user.id }, writeBack)
    const labels = async () => (await p.taskLabelLink.findMany({ where: { taskId }, include: { label: true } }))
      .map(link => link.label.name).sort()
    assert.ok(!('error' in (await move('in_progress'))))
    assert.equal((await p.task.findUniqueOrThrow({ where: { id: taskId } })).status, 'in_progress')
    assert.equal((await p.task.findUniqueOrThrow({ where: { id: taskId } })).assigneeUserId, null)
    assert.deepEqual(await labels(), ['bug', 'in-progress'])
    assert.ok(!('error' in (await move('done'))))
    assert.deepEqual(await labels(), ['bug'])
    assert.equal((await p.task.findUniqueOrThrow({ where: { id: taskId } })).status, 'done')
    assert.ok(!('error' in (await move('todo'))))
    assert.equal((await p.task.findUniqueOrThrow({ where: { id: taskId } })).status, 'inbox')
    await move('in_progress')
    const written = calls.length
    await applyInboundItem(p, context, issue('closed:completed', true))
    assert.equal((await p.task.findUniqueOrThrow({ where: { id: taskId } })).status, 'done')
    assert.deepEqual(await labels(), ['bug', 'in-progress'])
    assert.equal(calls.length, written, 'inbound closing never edits GitHub labels')
    assert.deepEqual(calls, ['open:in_progress', 'closed:completed', 'open', 'open:in_progress'])
  } finally { await cleanup(p, s) }
})
