import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { clearBoardSourceAdapters, registerBoardSourceAdapter, type BoardSourceAdapter } from '@nessie/board-sources'
import { sealSecret } from '@nessie/runtime'
import { LinearBoardConfigSchema } from '@nessie/schemas'
import { registerLinearBoardRoutes } from '../src/routes/board-sources/linear-boards.js'
import type { RouteDeps } from '../src/routes/types.js'
import { searchTasksForUser } from '../src/services/tasks.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const keyRing = { activeVersion: 'test', keys: { test: 'synthetic-encryption-secret' } } as const

dbTest('managed setup reuses the saved connection and gates discovery and route writes by its live owner', async t => {
  const savedEnv = { UOA_DOMAIN: process.env.UOA_DOMAIN, UOA_CONFIG_URL: process.env.UOA_CONFIG_URL }
  delete process.env.UOA_DOMAIN; delete process.env.UOA_CONFIG_URL
  t.after(() => {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  const db = new PrismaClient()
  const owner = await db.user.create({ data: { email: `${randomUUID()}@example.test`, displayName: 'Native fixture' } })
  const org = await db.organization.create({ data: { name: 'Synthetic native setup' } })
  const project = await db.project.create({ data: { organizationId: org.id, name: 'General' } })
  const team = await db.team.create({ data: { name: 'Selected team', projectId: project.id } })
  await db.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await db.organizationMember.create({ data: { organizationId: org.id, userId: owner.id, role: 'owner' } })
  await db.teamMember.create({ data: { teamId: team.id, userId: owner.id } })
  await db.projectMember.create({ data: { projectId: project.id, userId: owner.id } })
  const aggregateProject = await db.project.create({ data: { organizationId: org.id, teamId: team.id,
    name: 'Cross-project aggregate' } })
  await db.projectMember.create({ data: { projectId: aggregateProject.id, userId: owner.id } })
  const connection = await db.boardSourceConnection.create({ data: { organizationId: org.id,
    ownerUserId: owner.id, provider: 'linear', externalAccountId: randomUUID(), authMethod: 'api_key',
    credential: { create: { accessTokenCiphertext: sealSecret(keyRing, 'synthetic-key', 'board-source.credential') } },
  } })
  const source = await db.boardSource.create({ data: { organizationId: org.id, projectId: project.id,
    connectionId: connection.id, provider: 'linear', name: 'Saved source', container: { teamId: 'KM' },
    containerKey: 'KM', createdByUserId: owner.id } })
  const app = Fastify()
  t.after(async () => {
    await app.close(); clearBoardSourceAdapters()
    await db.organization.delete({ where: { id: org.id } })
    await db.user.delete({ where: { id: owner.id } }); await db.$disconnect()
  })
  let reads = 0
  let onDescribe: (() => Promise<void>) | null = null
  registerBoardSourceAdapter('linear', () => ({ provider: 'linear', auth: { apiKey: {
    form: { createUrl: 'https://example.test', createLabel: 'Key', fields: [] },
  } }, describeContainer: async () => {
    reads += 1
    await onDescribe?.()
    return { projects: [{ id: 'active-project', name: 'Active', state: 'started', archived: false }],
      states: [{ id: 'ready', name: 'Ready', suggestedCategory: 'todo' }], fields: [], members: [] }
  } }) as unknown as BoardSourceAdapter)
  let actorId = owner.id
  let selectedTeam = team.id
  let selectedOrganization = org.id
  let actorType = 'user'
  let onDestinationRead: (() => Promise<void>) | null = null
  const observed = db.$extends({ query: { board: { async findMany({ args, query }) {
    if (args.where?.managedSourceId === source.id && args.select?.name) await onDestinationRead?.()
    return query(args)
  } } } }) as unknown as PrismaClient
  registerLinearBoardRoutes(app, { prisma: observed, encryptionKeyRing: keyRing,
    requireActorContext: () => ({ actor: { actorId, actorType, roles: ['owner'] },
      tenant: { organizationId: selectedOrganization, teamId: selectedTeam }, actionContext: {} }),
    isProjectAccessibleToActor: async () => true,
  } as unknown as RouteDeps)
  const url = `/api/projects/${project.id}/sources/${source.id}/linear-boards`
  const body = { aggregate: { projectId: aggregateProject.id, boardId: null, name: 'All' },
    fallback: { projectId: project.id, boardId: null, name: 'General' }, projectIds: null, projectRoutes: [] }
  for (const method of ['GET', 'PUT'] as const) {
    actorId = randomUUID()
    const denied = await app.inject({ method, url, ...(method === 'PUT' ? { payload: body } : {}) })
    assert.equal(denied.statusCode, 403, denied.body)
  }
  assert.equal(reads, 0, 'another org admin cannot decrypt or discover through the owner connection')
  actorId = owner.id
  for (const method of ['GET', 'PUT'] as const) {
    const invalid = await app.inject({ method, url: `/api/projects/invalid/sources/${source.id}/linear-boards`,
      ...(method === 'PUT' ? { payload: body } : {}) })
    assert.equal(invalid.statusCode, 400, invalid.body)
  }
  assert.equal(reads, 0, 'invalid path identifiers are refused before discovery')
  actorId = owner.id; selectedTeam = randomUUID()
  assert.equal((await app.inject({ method: 'GET', url })).statusCode, 404)
  assert.equal(reads, 0, 'the selected-team boundary precedes provider discovery')
  selectedTeam = team.id; actorType = 'agent'
  assert.equal((await app.inject({ method: 'GET', url })).statusCode, 403)
  actorType = 'user'
  const discovered = await app.inject({ method: 'GET', url })
  assert.equal(discovered.statusCode, 200, discovered.body)
  assert.equal(discovered.json().data.projects[0].id, 'active-project')
  assert.deepEqual(discovered.json().data.boards, [])
  assert.equal(discovered.body.includes('synthetic-key'), false)
  const nativeDefault = await db.board.create({ data: { organizationId: org.id, projectId: project.id,
    name: 'Native default', isDefault: true, position: 0 } })
  const configured = await app.inject({ method: 'PUT', url, payload: body })
  assert.equal(configured.statusCode, 200, configured.body)
  assert.equal(await db.boardSourceConnection.count({ where: { organizationId: org.id } }), 1)
  assert.equal(await db.boardColumn.count({ where: { board: { managedSourceId: source.id } } }), 2)
  const config = LinearBoardConfigSchema.parse(configured.json().data)
  await db.board.update({ where: { id: config.aggregateBoardId }, data: { name: 'All delivery work' } })
  await db.board.update({ where: { id: config.fallback.boardId }, data: { name: 'General delivery work' } })
  const rediscovered = await app.inject({ method: 'GET', url })
  assert.equal(rediscovered.statusCode, 200, rediscovered.body)
  assert.deepEqual(rediscovered.json().data.configuration, config)
  const destinations = new Map(rediscovered.json().data.boards.map((
    board: { id: string; projectId: string; name: string },
  ) =>
    [board.id, { projectId: board.projectId, name: board.name }]))
  assert.equal(destinations.size, 2, 'setup lists only configured destinations, excluding native boards')
  assert.deepEqual(destinations.get(config.aggregateBoardId), { projectId: aggregateProject.id, name: 'All delivery work' })
  assert.deepEqual(destinations.get(config.fallback.boardId), { projectId: project.id, name: 'General delivery work' })
  assert.equal((await db.board.findUniqueOrThrow({ where: { id: nativeDefault.id } })).managedSourceId, null)
  const otherProject = await db.project.create({ data: { organizationId: org.id, name: 'Other team project' } })
  const otherTeam = await db.team.create({ data: { projectId: otherProject.id, name: 'Other team' } })
  await db.project.update({ where: { id: otherProject.id }, data: { teamId: otherTeam.id } })
  onDestinationRead = async () => {
    await db.board.update({ where: { id: config.aggregateBoardId }, data: { projectId: otherProject.id } })
  }
  const rehomedAfterAuthority = await app.inject({ method: 'GET', url })
  assert.equal(rehomedAfterAuthority.statusCode, 409, rehomedAfterAuthority.body)
  assert.equal(rehomedAfterAuthority.json().error.code, 'LINEAR_DESTINATION_CHANGED')
  assert.equal(rehomedAfterAuthority.body.includes('All delivery work'), false,
    'even an organisation owner cannot read a destination rehomed outside the selected team')
  onDestinationRead = null
  await db.board.update({ where: { id: config.aggregateBoardId }, data: { projectId: aggregateProject.id } })
  const adopted = await app.inject({ method: 'PUT', url, payload: { ...body,
    aggregate: { ...body.aggregate, projectId: project.id, boardId: nativeDefault.id } } })
  assert.equal(adopted.statusCode, 409, adopted.body)
  assert.equal(adopted.json().error.code, 'LINEAR_DESTINATION_NATIVE_DEFAULT')
  assert.deepEqual((await db.boardSource.findUniqueOrThrow({ where: { id: source.id } })).linearBoardConfig, config)

  const task = await db.task.create({ data: { organizationId: org.id, projectId: project.id,
    boardId: config.fallback.boardId, title: 'Shared search managed mirror' } })
  await db.taskExternalLink.create({ data: { organizationId: org.id, taskId: task.id, sourceId: source.id,
    externalId: 'KM-1', externalKey: 'KM-1', externalUrl: 'https://linear.app/example/issue/KM-1',
    remoteProjectKnown: true, remoteProjectId: null, remoteStateId: 'ready' } })
  for (const boardId of [config.aggregateBoardId, config.fallback.boardId]) {
    const column = await db.boardColumn.findFirstOrThrow({ where: { boardId } })
    await db.taskBoardPlacement.create({ data: { taskId: task.id, boardId, columnId: column.id,
      sourceId: source.id } })
  }
  await db.task.create({ data: { organizationId: org.id, projectId: project.id,
    title: 'Shared search native task outside the projection' } })
  const search = await searchTasksForUser(db, org.id, { boardId: config.aggregateBoardId,
    projectId: aggregateProject.id, text: 'Shared search', limit: 10 }, [project.id, aggregateProject.id], 'synthetic-cursor-secret',
  owner.id, undefined, team.id, { mode: 'semantic', embeddingModel: null, queryEmbedding: null })
  assert.deepEqual(search.data.map(row => row.id), [task.id], 'semantic mode cannot bypass managed membership')
  onDescribe = async () => {
    await db.boardSource.update({ where: { id: source.id }, data: { container: { teamId: 'changed' } } })
  }
  const changed = await app.inject({ method: 'GET', url })
  assert.equal(changed.statusCode, 409, changed.body)
  assert.equal(changed.json().error.code, 'LINEAR_SOURCE_CHANGED_RETRY')
  assert.equal(changed.body.includes('All delivery work'), false)
  await db.boardSource.update({ where: { id: source.id }, data: { container: { teamId: 'KM' } } })
  onDescribe = async () => {
    await db.organizationMember.update({ where: { organizationId_userId: {
      organizationId: org.id, userId: owner.id } }, data: { deactivatedAt: new Date() } })
  }
  const revokedDuringDiscovery = await app.inject({ method: 'GET', url })
  assert.equal(revokedDuringDiscovery.statusCode, 403, revokedDuringDiscovery.body)
  assert.equal(revokedDuringDiscovery.body.includes('All delivery work'), false)
  onDescribe = null
  await db.organizationMember.update({ where: { organizationId_userId: {
    organizationId: org.id, userId: owner.id } }, data: { deactivatedAt: new Date() } })
  const priorReads = reads
  const revoked = await app.inject({ method: 'GET', url })
  assert.equal(revoked.statusCode, 403, revoked.body)
  assert.equal(reads, priorReads, 'revocation stops the saved credential before provider access')
  await db.organizationMember.update({ where: { organizationId_userId: {
    organizationId: org.id, userId: owner.id } }, data: { deactivatedAt: null } })
  const externalOrgId = `linear-org-${randomUUID()}`
  const externalTeamId = `linear-team-${randomUUID()}`
  const boundUserId = randomUUID()
  const uoaSub = `linear-owner-${boundUserId}`
  const boundOrg = await db.organization.create({ data: { externalOrgId, name: null } })
  t.after(async () => {
    await db.organization.deleteMany({ where: { id: boundOrg.id } })
    await db.user.deleteMany({ where: { id: boundUserId } })
  })
  const boundOwner = await db.user.create({ data: { id: boundUserId, uoaSub } })
  await db.organizationPrincipal.create({ data: { organizationId: boundOrg.id, userId: boundOwner.id, uoaSub } })
  await db.productAccountLink.create({ data: { organizationId: boundOrg.id, userId: boundOwner.id,
    productSlug: 'nessie', status: 'linked', activeOrgId: externalOrgId, activeTeamId: externalTeamId,
    uoaSub, uoaTokenVersion: 1 } })
  const boundAnchor = await db.project.create({ data: { organizationId: boundOrg.id, name: null } })
  const boundTeam = await db.team.create({ data: { projectId: boundAnchor.id, name: null,
    externalOrgId, externalTeamId } })
  await db.project.update({ where: { id: boundAnchor.id }, data: { teamId: boundTeam.id } })
  const boundConnection = await db.boardSourceConnection.create({ data: { organizationId: boundOrg.id,
    ownerUserId: boundOwner.id, provider: 'linear', externalAccountId: randomUUID(), authMethod: 'api_key',
    credential: { create: { accessTokenCiphertext: sealSecret(keyRing, 'synthetic-bound-key', 'board-source.credential') } },
  } })
  const boundSource = await db.boardSource.create({ data: { organizationId: boundOrg.id,
    projectId: boundAnchor.id, connectionId: boundConnection.id, provider: 'linear', name: 'Bound source',
    container: { teamId: 'KM' }, containerKey: 'KM', createdByUserId: boundOwner.id } })
  actorId = boundOwner.id
  selectedTeam = boundTeam.id
  selectedOrganization = boundOrg.id
  const missingUoaIdentity = await app.inject({ method: 'GET',
    url: `/api/projects/${boundAnchor.id}/sources/${boundSource.id}/linear-boards` })
  assert.equal(missingUoaIdentity.statusCode, 403, missingUoaIdentity.body)
  assert.equal(reads, priorReads, 'a bound UOA organization cannot fall back to native membership')
})
