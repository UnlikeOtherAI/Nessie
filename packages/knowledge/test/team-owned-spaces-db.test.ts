import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient, type Prisma } from '@prisma/client'
import { createNativeKnowledgeProvider, loadSpaceViewer, type SpaceViewer } from '../src/index.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

// Provider/SQL proof with supplied viewer admission, not signed HTTP or live UOA.
dbTest('237 team-owned readable spaces page/count before selection across mixed ownership and grants', async t => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID(), userId = randomUUID(), projectId = randomUUID(), siblingId = randomUUID()
  const teamId = randomUUID(), foreignTeamId = randomUUID(), foreignProjectId = randomUUID(), agentId = randomUUID()
  const at = new Date('2026-10-16T09:00:00.000Z')
  const expected = Array.from({ length: 237 }, () => randomUUID()).sort().reverse()
  const extraIds = { project: randomUUID(), agent: randomUUID(), personal: randomUUID(), unreadable: randomUUID(),
    personalOwned: randomUUID(), foreign: randomUUID(), deleted: randomUUID(), wrongOwner: randomUUID(),
    wrongProject: randomUUID() }
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.$disconnect()
  })
  await prisma.organization.create({ data: { id: organizationId, name: 'Team-owned selector fixture' } })
  // An unbound local install: its one local human/membership is fixture authority.
  await prisma.user.create({ data: { id: userId, email: `${userId}@pagination.invalid`, displayName: 'Local reader' } })
  await prisma.organizationMember.create({ data: { organizationId, userId, role: 'member' } })
  await prisma.project.createMany({ data: [projectId, siblingId, foreignProjectId].map(id => ({
    id, organizationId, name: id,
  })) })
  await prisma.team.createMany({ data: [{ id: teamId, projectId }, { id: foreignTeamId, projectId: foreignProjectId }]
    .map(row => ({ ...row, name: row.id })) })
  await prisma.project.update({ where: { id: siblingId }, data: { teamId } })
  await prisma.projectMember.createMany({ data: [projectId, siblingId, foreignProjectId].map(id => ({
    projectId: id, userId, role: 'member',
  })) })
  await prisma.agent.create({ data: { id: agentId, organizationId, projectId, teamId, name: 'Visible fixture agent' } })
  const common = { organizationId, projectId, teamId, createdBy: randomUUID(), updatedAt: at, createdAt: at,
    visibility: 'organization' as const }
  await prisma.knowledgeSpace.createMany({ data: expected.map((id, index) => ({ ...common, id,
    projectId: index % 2 ? siblingId : projectId, name: `Owned space ${index + 1}`,
    visibility: index === 236 ? 'private' as const : 'organization' as const,
  })) })
  const extras: Prisma.KnowledgeSpaceCreateManyInput[] = [
    { ...common, id: extraIds.project, teamId: null, name: 'Readable project-owned' },
    { ...common, id: extraIds.agent, teamId: null, ownerAgentId: agentId,
      visibility: 'private', name: 'Readable agent-owned' },
    { ...common, id: extraIds.personal, teamId: null, userId, createdBy: userId,
      visibility: 'private', name: 'Own personal' },
    { ...common, id: extraIds.personalOwned, userId, createdBy: userId,
      visibility: 'private', name: 'Own personal with explicit team ownership' },
    { ...common, id: extraIds.unreadable, visibility: 'private', name: 'Unreadable selected-team' },
    { ...common, id: extraIds.foreign, projectId: foreignProjectId, teamId: foreignTeamId,
      visibility: 'private', name: 'Granted foreign-team' },
    { ...common, id: extraIds.deleted, deletedAt: at, name: 'Deleted selected-team' },
    { ...common, id: extraIds.wrongOwner, teamId: foreignTeamId, name: 'Readable other owner' },
    { ...common, id: extraIds.wrongProject, projectId: foreignProjectId, name: 'Misfiled other project' },
  ]
  await prisma.knowledgeSpace.createMany({ data: extras })
  await prisma.knowledgeSpaceMember.createMany({
    data: [expected[236]!, extraIds.foreign, extraIds.agent].map(spaceId => ({ organizationId, spaceId, userId })),
  })
  const provider = createNativeKnowledgeProvider(prisma)
  const loadLocalViewer = () => loadSpaceViewer(prisma, organizationId, { actorType: 'user', actorId: userId }, {
    teamId, liveEntitlements: { kind: 'local', organizationId, userId },
  })
  const viewer = await loadLocalViewer()
  const list = (options: { cursor?: string; direction?: 'forward' | 'backward'; limit?: number;
    projectId?: string; includePersonal?: boolean; teamOwnedOnly?: boolean; agentOwnedOnly?: boolean;
    excludeAgentOwned?: boolean; viewer?: SpaceViewer } = {}) =>
    provider.listSpaces({ organizationId, teamOwnedOnly: true, limit: 25, viewer, ...options })
  const first = await list()
  assert.equal(first.meta.total, 237)
  assert.deepEqual(first.data.map(row => row.id), expected.slice(0, 25))
  assert.equal(first.meta.previousCursor, null)
  const reached = first.data.map(row => row.id)
  let cursor = first.meta.cursor
  while (cursor) {
    const page = await list({ cursor })
    assert.equal(page.meta.total, 237)
    reached.push(...page.data.map(row => row.id))
    cursor = page.meta.cursor
  }
  assert.deepEqual(reached, expected, 'stable tied timestamps reach every eligible ID once')
  const second = await list({ cursor: first.meta.cursor! })
  const previous = await list({ cursor: second.meta.previousCursor!, direction: 'backward' })
  assert.deepEqual(previous.data.map(row => row.id), expected.slice(0, 25))
  assert.equal(previous.meta.hasMore, true)
  assert.equal(previous.meta.previousCursor, null)
  const capped = await list({ limit: 999 })
  assert.equal(capped.data.length, 200)
  assert.equal(capped.meta.total, 237)
  assert.deepEqual((await list({ cursor: capped.meta.cursor!, limit: 200 })).data.map(row => row.id),
    expected.slice(200))
  const sibling = await list({ projectId: siblingId, limit: 200 })
  assert.deepEqual(sibling.data.map(row => row.id), expected.filter((_, index) => index % 2 === 1))
  assert.equal(sibling.meta.total, 118)
  assert.deepEqual((await list({ projectId: foreignProjectId })).data, [],
    'explicit scope can only narrow readability')
  const ordinary = await list({ teamOwnedOnly: false, includePersonal: true, limit: 200 })
  assert.equal(ordinary.meta.total, 242, 'ordinary readable discovery retains other owning scopes')
  const ordinaryMore = await list({ teamOwnedOnly: false, includePersonal: true, limit: 200,
    cursor: ordinary.meta.cursor! })
  assert.deepEqual(new Set([...ordinary.data, ...ordinaryMore.data].map(row => row.id)), new Set([
    ...expected, extraIds.project, extraIds.agent, extraIds.personal, extraIds.personalOwned, extraIds.wrongOwner,
  ]))
  const personalIncluded = await list({ includePersonal: true })
  assert.equal(personalIncluded.meta.total, 238, 'includePersonal still requires explicit team ownership')
  assert.deepEqual((await list({ teamOwnedOnly: false, agentOwnedOnly: true })).data.map(row => row.id),
    [extraIds.agent])
  assert.deepEqual((await list({ agentOwnedOnly: true })).data, [], 'agent-owned and team-owned scopes intersect')
  assert.equal((await list({ teamOwnedOnly: false, includePersonal: true, excludeAgentOwned: true })).meta.total, 241)
  for (const role of ['admin', 'owner', 'member']) {
    await prisma.organizationMember.update({ where: { organizationId_userId: { organizationId, userId } },
      data: { role } })
    assert.equal((await list({ viewer: await loadLocalViewer() })).meta.total, 237,
      'an organisation role never reveals foreign/private rows')
  }
  const noTeam = await list({ viewer: { ...viewer, team: null }, includePersonal: true })
  assert.deepEqual(noTeam.data, [])
  assert.equal(noTeam.meta.total, 0)
  const denied = await list({ viewer: { ...viewer, baseEntitled: false } })
  assert.deepEqual(denied.data, [])
  assert.equal(denied.meta.total, 0)
  const foreignViewer = await loadSpaceViewer(prisma, organizationId, { actorType: 'user', actorId: userId }, {
    teamId: foreignTeamId, liveEntitlements: { kind: 'local', organizationId, userId },
  })
  assert.deepEqual((await list({ viewer: foreignViewer })).data.map(row => row.id), [extraIds.foreign])
  await prisma.knowledgeSpace.delete({ where: { id: expected[24] } })
  assert.deepEqual((await list({ cursor: first.meta.cursor! })).data.map(row => row.id), expected.slice(25, 50),
    'a deleted tied boundary retains its old cursor meaning')
  await prisma.knowledgeSpaceMember.deleteMany({ where: { spaceId: expected[236], userId } })
  const afterRevocation = await list({ viewer: await loadLocalViewer(), limit: 200 })
  assert.equal(afterRevocation.meta.total, 235, 'the matching count reflects a revoked grant and deleted row')
})
