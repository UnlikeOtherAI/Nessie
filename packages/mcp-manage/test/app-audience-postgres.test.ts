import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { canAccessInstanceScope, createInstance, resolveMcpUserAccess, setAppConnectionAudience } from '../src/index.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('editing a connector audience keeps a personal credential private and follows live project membership', async () => {
  const db = new PrismaClient()
  const organizationId = randomUUID()
  const creator = randomUUID(), person = randomUUID(), outside = randomUUID()
  const catalog = randomUUID()
  const people = [creator, person, outside]
  const actor = (actorId: string, teamId: string) => ({
    tenant: { organizationId, teamId }, actor: { actorType: 'user', actorId, roles: ['member'] }, actionContext: {},
  }) as AuthorizedActionContext
  try {
    await db.organization.create({ data: { id: organizationId, name: 'Audience fixture' } })
    await db.user.createMany({ data: people.map(id => ({ id, email: id + '@test.local', displayName: 'Fixture member' })) })
    await db.organizationMember.createMany({ data: people.map(userId => ({ organizationId, userId, role: 'member' as const })) })
    const project = await db.project.create({ data: { organizationId, name: 'Selected' } })
    const team = await db.team.create({ data: { projectId: project.id, name: 'Audience' } })
    const sibling = await db.project.create({ data: { organizationId, name: 'Other' } })
    const otherTeam = await db.team.create({ data: { projectId: sibling.id, name: 'Sibling' } })
    await db.teamMember.createMany({ data: [{ teamId: team.id, userId: creator }, { teamId: team.id, userId: person },
      { teamId: otherTeam.id, userId: outside }, { teamId: otherTeam.id, userId: person }] })
    await db.projectMember.createMany({ data: [creator, person].map(userId => ({ projectId: project.id, userId })) })
    await db.mcpCatalogEntry.create({ data: { id: catalog, organizationId, createdBy: creator, label: 'Custom fixture',
      name: 'fixture-' + catalog, description: 'Personal and shared account access', protocol: 'http', authMethod: 'none', authConfig: { method: 'none' },
      status: 'published', visibility: 'public', moderationState: 'approved',
      defaultTransportConfig: { transport: 'http', url: 'https://93.184.216.34/mcp' } } })
    const owner = actor(creator, team.id)
    const row = await createInstance(db, owner, { catalogEntryId: catalog, scopeType: 'user', scopeId: creator })
    await db.mcpServerInstance.update({ where: { id: row.id }, data: { credentialRef: 'private-fixture-reference' } })
    const save = (userIds: string[], projectIds: string[], allProjects = false) =>
      setAppConnectionAudience(db, owner, row.id, { scopeType: 'custom', customAudience: { userIds, projectIds, allProjects } })
    const canUse = async (userId: string, teamId = team.id) => canAccessInstanceScope(
      await resolveMcpUserAccess(db, organizationId, userId, teamId, undefined, actor(userId, teamId)), userId, 'custom', row.id,
    )
    await assert.rejects(save([outside], []))
    await save([], [project.id])
    assert.equal((await db.mcpServerInstance.findUniqueOrThrow({ where: { id: row.id } })).credentialRef, null)
    assert.equal((await db.mcpServerCredentialOverride.findFirstOrThrow({ where: {
      instanceId: row.id, principalId: creator, principalType: 'user' } })).credentialRef, 'private-fixture-reference')
    assert.equal(await canUse(person), true)
    assert.equal(await canUse(person, otherTeam.id), false)
    await db.projectMember.deleteMany({ where: { projectId: project.id, userId: person } })
    assert.equal(await canUse(person), false)
    await save([person], [])
    assert.equal(await canUse(person), true)
    await save([], [], true)
    assert.equal(await canUse(person), false)
    await db.projectMember.create({ data: { projectId: project.id, userId: person } })
    assert.equal(await canUse(person), true)
    await assert.rejects(setAppConnectionAudience(db, actor(person, team.id), row.id, { scopeType: 'user' }))
    await setAppConnectionAudience(db, owner, row.id, { scopeType: 'user' })
    const personal = await db.mcpServerInstance.findUniqueOrThrow({ where: { id: row.id } })
    assert.equal(personal.scopeId, creator)
    assert.equal(personal.credentialRef, 'private-fixture-reference')
    assert.equal(await canUse(person), false)
  } finally {
    await db.mcpCatalogEntry.deleteMany({ where: { id: catalog } })
    await db.organization.deleteMany({ where: { id: organizationId } })
    await db.user.deleteMany({ where: { id: { in: people } } })
    await db.$disconnect()
  }
})
