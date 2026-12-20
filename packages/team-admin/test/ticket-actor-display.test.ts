import { searchProjectTasks } from '../src/project-task-search.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { DelegatedTicketWorkSchema, parseAgentId, type TaskCommentRecord, type TaskAttachmentRecord } from '@nessie/schemas'
import { projectTicketActors, readTicketActorDisplay } from '../src/ticket-actor-display.js'
import { projectTicketComments, projectTicketAttachments } from '../src/ticket-comment-display.js'
import type { ProjectTaskRecord } from '../src/project-task-records.js'
import { mapProjectTask, projectTaskInclude } from '../src/project-task-records.js'
import { seedTaskActivity } from './task-activity-db-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('private assignment and comment attribution use the live owner without changing stored audit actors', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTaskActivity(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const privateName = 'PRIVATE-WORKER-SENTINEL'
  await prisma.agent.update({ where: { id: s.agentId }, data: {
    visibility: 'private', ownerUserId: s.memberId, name: privateName,
  } })
  const stored = await prisma.task.update({ where: { id: s.nativeTaskId }, data: {
    agentId: s.agentId, assigneeAgentId: s.agentId, ownerUserId: s.memberId,
  }, include: projectTaskInclude })
  const task = mapProjectTask(stored)
  const names = async () => new Map([[s.memberId, 'Canonical UOA Owner'], [s.secondMemberId, 'New canonical owner']])
  const input = { organizationId: s.organizationId, teamId: s.teamId,
    viewerUserId: s.secondMemberId, personNames: names }
  const [publicTask] = await projectTicketActors(prisma, [task], input)
  assert.equal(publicTask!.agentId, null)
  assert.equal(publicTask!.assigneeAgentId, null)
  assert.equal(publicTask!.assigneeUserId, s.memberId)
  assert.equal(publicTask!.assigneeName, 'Canonical UOA Owner')
  assert.equal(publicTask!.assigneeDelegated, true)
  assert.ok(!JSON.stringify(publicTask).includes(s.agentId))
  assert.ok(!JSON.stringify(publicTask).includes(privateName))
  const comment = { author: { kind: 'agent', agentId: parseAgentId(s.agentId) },
    attachments: [], viewerCanEdit: true, viewerCanDelete: true } as TaskCommentRecord
  const [publicComment] = await projectTicketComments(prisma, [comment], input)
  assert.deepEqual(publicComment!.author, { kind: 'delegated', owner: {
    userId: s.memberId, name: 'Canonical UOA Owner',
  } })
  assert.equal(publicComment!.viewerCanEdit, false)
  assert.ok(!JSON.stringify(publicComment).includes(s.agentId))
  const file = { removed: { byAgentId: s.agentId, byUserId: null, reason: 'PRIVATE-WORK-NOTE' } } as TaskAttachmentRecord
  const [publicFile] = await projectTicketAttachments(prisma, [file], input)
  assert.equal(publicFile!.removed!.byAgentId, null)
  assert.equal(publicFile!.removed!.reason, null)
  assert.equal(publicFile!.removed!.delegatedOwner?.name, 'Canonical UOA Owner')
  const search = (filters: Parameters<typeof searchProjectTasks>[2]) => searchProjectTasks(
    prisma, s.organizationId, filters, { projectIds: [s.projectId], isReadable: async () => true },
  )
  assert.ok((await search({ assigneeUserId: s.memberId })).data.some((row) => row.id === task.id))
  assert.ok(!(await search({ unassigned: true })).data.some((row) => row.id === task.id))
  await prisma.agent.update({ where: { id: s.agentId }, data: { visibility: 'team' } })
  assert.ok(!(await search({ assigneeUserId: s.memberId })).data.some((row) => row.id === task.id),
    'ordinary shared agents are not grouped under their owner')
  await prisma.agent.update({ where: { id: s.agentId }, data: { visibility: 'private' } })
  const [ownerTask] = await projectTicketActors(prisma, [task], { ...input, viewerUserId: s.memberId })
  assert.deepEqual(ownerTask, task)
  const [ownerComment] = await projectTicketComments(prisma, [comment], { ...input, viewerUserId: s.memberId })
  assert.deepEqual(ownerComment!.author, comment.author)
  await prisma.agent.update({ where: { id: s.agentId }, data: { ownerUserId: s.secondMemberId } })
  const [formerOwner] = await projectTicketActors(prisma, [task], { ...input, viewerUserId: s.memberId })
  assert.equal(formerOwner!.assigneeAgentId, null, 'changing ownership revokes private identity visibility immediately')
  assert.equal(formerOwner!.assigneeUserId, s.secondMemberId)
  assert.equal(formerOwner!.assigneeName, 'New canonical owner')
  assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: s.nativeTaskId } })).assigneeAgentId, s.agentId)
  const otherTeam = await prisma.team.create({ data: { name: 'Another selected team', projectId: s.otherProjectId } })
  await prisma.agent.update({ where: { id: s.agentId }, data: { teamId: otherTeam.id } })
  assert.deepEqual((await readTicketActorDisplay(prisma, { ...input, agentIds: [s.agentId] })).get(s.agentId),
    { kind: 'unavailable' }, 'historical references cannot expose an agent moved out of the selected team')
  await prisma.agent.update({ where: { id: s.agentId }, data: { teamId: s.teamId, visibility: 'team' } })
  assert.deepEqual((await projectTicketActors(prisma, [task], input))[0], task)
  const otherOrg = await prisma.organization.create({ data: { name: 'Other scoped organisation' } })
  t.after(async () => { await prisma.organization.delete({ where: { id: otherOrg.id } }) })
  const outside = await readTicketActorDisplay(prisma, { ...input, organizationId: otherOrg.id, agentIds: [s.agentId] })
  assert.deepEqual(outside.get(s.agentId), { kind: 'unavailable' })
})

test('a missing owner never matches an unattended viewer', async () => {
  const prisma = { agent: { findMany: async () => [
    { id: 'unowned', name: 'Private', visibility: 'private', ownerUserId: null },
  ] } } as unknown as PrismaClient
  const actors = await readTicketActorDisplay(prisma, { organizationId: 'org', teamId: 'team',
    viewerUserId: null, agentIds: ['unowned'], personNames: async () => new Map() })
  assert.deepEqual(actors.get('unowned'), { kind: 'unavailable' })
})

test('projectTicketActors resolves live names for UOA assignees and owners with null stored displayName', async () => {
  const assigneeUserId = '10000000-0000-4000-8000-000000000011'
  const ownerUserId = '10000000-0000-4000-8000-000000000012'
  const lookedUp: string[][] = []
  const prisma = {
    agent: { findMany: async () => [] },
  } as unknown as PrismaClient

  const uoaAssignedTask = {
    id: '20000000-0000-4000-8000-000000000001',
    organizationId: '30000000-0000-4000-8000-000000000001',
    projectId: '40000000-0000-4000-8000-000000000001',
    boardId: null,
    iterationId: null,
    fieldValues: {},
    externalLink: null,
    storyPoints: null,
    agentId: null,
    parentTaskId: null,
    type: null,
    runId: null,
    status: 'assigned',
    priority: 'medium',
    dueDate: null,
    archivedAt: null,
    title: 'Support ticket',
    purpose: null,
    detail: null,
    assigneeUserId,
    assigneeAgentId: null,
    assigneeName: null,
    ownerUserId,
    ownerName: null,
    createdByUserId: ownerUserId,
    labels: [],
    commentCount: 0,
    attachmentCount: 0,
    evalProgress: null,
    viewerCanEdit: true,
    createdAt: '2026-12-20T10:00:00.000Z',
    updatedAt: '2026-12-20T10:00:00.000Z',
  } satisfies ProjectTaskRecord

  const [projected] = await projectTicketActors(prisma, [uoaAssignedTask], {
    organizationId: uoaAssignedTask.organizationId,
    teamId: '50000000-0000-4000-8000-000000000001',
    viewerUserId: ownerUserId,
    personNames: async (userIds) => {
      lookedUp.push([...userIds])
      return new Map([
        [assigneeUserId, 'QA Support Member'],
        [ownerUserId, 'Ondra Rafaj'],
      ])
    },
  })

  assert.deepEqual(lookedUp, [[assigneeUserId, ownerUserId]])
  assert.equal(projected?.assigneeName, 'QA Support Member')
  assert.equal(projected?.ownerName, 'Ondra Rafaj')
})

test('delegated work cannot carry private references or free text', () => {
  const owner = { userId: '10000000-0000-4000-8000-000000000001', name: 'Owner' }
  assert.ok(DelegatedTicketWorkSchema.safeParse({ owner, status: 'active' }).success)
  for (const extra of ['agentId', 'thread', 'triggerId', 'config', 'pendingReminder', 'note', 'workId']) {
    assert.equal(DelegatedTicketWorkSchema.safeParse({ owner, status: 'active', [extra]: 'secret' }).success, false)
  }
  assert.equal(DelegatedTicketWorkSchema.safeParse({ owner, status: 'free text' }).success, false)
})
