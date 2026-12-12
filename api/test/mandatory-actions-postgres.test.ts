import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, PendingMandatoryAction } from '@nessie/schemas'
import { registerMandatoryActionsRoutes } from '../src/routes/mandatory-actions.js'
import type { RouteDeps } from '../src/routes/types.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('mandatory app actions check roles, membership, order and individual completion', async t => {
  const prisma = new PrismaClient()
  const server = Fastify()
  const organizationId = randomUUID()
  const [owner, lead, member] = [randomUUID(), randomUUID(), randomUUID()] as const
  const [firstApp, secondApp] = [randomUUID(), randomUUID()] as const
  const catalogs = [firstApp, secondApp]
  t.after(async () => {
    await server.close()
    await prisma.mcpCatalogEntry.deleteMany({ where: { id: { in: catalogs } } })
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [owner, lead, member] } } })
    await prisma.$disconnect()
  })
  await prisma.organization.create({ data: { id: organizationId, name: 'Mandatory app checks' } })
  for (const id of [owner, lead, member]) {
    await prisma.user.create({ data: { id, displayName: 'Local fixture', email: id + '@example.test' } })
    await prisma.organizationMember.create({ data: { organizationId, userId: id, role: id === owner ? 'owner' : 'member' } })
  }
  const project = await prisma.project.create({ data: { organizationId, name: 'Primary project' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Primary team' } })
  const siblingProject = await prisma.project.create({ data: { organizationId, name: 'Sibling project' } })
  const sibling = await prisma.team.create({ data: { projectId: siblingProject.id, name: 'Sibling team' } })
  for (const id of [owner, lead, member]) {
    await prisma.teamMember.create({ data: { teamId: team.id, userId: id, role: id === lead ? 'admin' : 'member' } })
  }
  await prisma.teamMember.create({ data: { teamId: sibling.id, userId: member } })
  await prisma.projectMember.create({ data: { projectId: project.id, userId: member } })
  for (const id of catalogs) {
    await prisma.mcpCatalogEntry.create({ data: { id, name: 'mandatory-' + id, organizationId,
      label: id === firstApp ? 'Workspace tasks' : 'Team notes', description: 'Fixture app', protocol: 'http',
      authMethod: 'none', authConfig: { method: 'none' }, createdBy: owner,
      defaultTransportConfig: { transport: 'http', url: 'https://example.com/mcp' },
      status: 'published', visibility: 'public', moderationState: 'approved' } })
  }
  let userId = member
  let teamId = team.id
  registerMandatoryActionsRoutes(server, { prisma, requireActorContext: () => ({
    tenant: { organizationId, teamId }, actor: { actorType: 'user', actorId: userId, roles: [] }, actionContext: {},
  }) as unknown as AuthorizedActionContext } as RouteDeps)
  const put = (id: string, scopeType: string, sortOrder: number, projectId?: string) => server.inject({
    method: 'PUT', url: '/api/v1/integrations/apps/' + id + '/mandatory-actions', payload: { scopeType, required: true, sortOrder, projectId },
  })
  const pending = async () => {
    const response = await server.inject({ method: 'GET', url: '/api/v1/integrations/mandatory-actions' })
    assert.equal(response.statusCode, 200, response.body)
    return (response.json().data as PendingMandatoryAction[]).map(rule => rule.targetId)
  }
  assert.equal((await put(firstApp, 'organization', 40)).statusCode, 403)
  userId = lead
  assert.equal((await put(firstApp, 'team', 40)).statusCode, 200)
  assert.equal((await put(firstApp, 'organization', 40)).statusCode, 403)
  userId = owner
  assert.equal((await put(firstApp, 'organization', 50)).statusCode, 200)
  assert.equal((await put(secondApp, 'project', 5, siblingProject.id)).statusCode, 403)
  assert.equal((await put(secondApp, 'project', 5, project.id)).statusCode, 200)
  userId = member
  assert.deepEqual(await pending(), [secondApp, firstApp])
  teamId = sibling.id
  assert.deepEqual(await pending(), [firstApp])
  teamId = team.id
  await prisma.projectMember.deleteMany({ where: { projectId: project.id, userId: member } })
  assert.deepEqual(await pending(), [firstApp])
  const shared = await prisma.mcpServerInstance.create({ data: { organizationId, catalogEntryId: firstApp,
    installedBy: member, scopeType: 'team', scopeId: team.id, lifecycleState: 'active' } })
  await prisma.mcpServerCredentialOverride.create({ data: { instanceId: shared.id, principalType: 'user',
    principalId: member, credentialRef: 'secret_private_fixture' } })
  await prisma.mcpServerInstance.create({ data: { organizationId, catalogEntryId: firstApp,
    installedBy: owner, scopeType: 'user', scopeId: owner, lifecycleState: 'active' } })
  assert.deepEqual(await pending(), [firstApp], 'a shared install with a personal key and another member’s account do not count')
  const instance = await prisma.mcpServerInstance.create({ data: { organizationId, catalogEntryId: firstApp,
    installedBy: member, scopeType: 'user', scopeId: member, transportConfig: {}, lifecycleState: 'pending_setup' } })
  assert.deepEqual(await pending(), [firstApp])
  await prisma.mcpServerInstance.update({ where: { id: instance.id }, data: { lifecycleState: 'active' } })
  assert.deepEqual(await pending(), [])
  userId = lead
  assert.deepEqual(await pending(), [firstApp], 'each member completes their own requirement')
  userId = member
  await prisma.mcpServerInstance.update({ where: { id: instance.id }, data: { scopeType: 'project', scopeId: project.id } })
  assert.deepEqual(await pending(), [firstApp], 'widening the only personal account reopens the requirement')
  await prisma.mcpServerInstance.update({ where: { id: instance.id },
    data: { scopeType: 'user', scopeId: member, lifecycleState: 'error' } })
  assert.deepEqual(await pending(), [firstApp])
})
