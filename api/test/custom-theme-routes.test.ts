import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import Fastify from 'fastify'
import AdmZip from 'adm-zip'
import { PNG } from 'pngjs'
import { PrismaClient } from '@prisma/client'
import { exampleCustomTheme, type AuthorizedActionContext } from '@nessie/schemas'
import { registerCustomThemeRoutes } from '../src/routes/custom-themes.js'
import { registerScopedSettingsRoutes } from '../src/routes/scoped-settings.js'
import { writeScopedSetting } from '@nessie/runtime'
import type { RouteDeps } from '../src/routes/types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('theme routes enforce scope, selection isolation, defaults and atomic deletion against Postgres', async () => {
  const prisma = new PrismaClient()
  const orgId = randomUUID(), projectId = randomUUID(), teamA = randomUUID(), teamB = randomUUID()
  const ownerId = randomUUID(), adminId = randomUUID(), memberId = randomUUID()
  let actor = { actor: { actorType: 'user', actorId: ownerId, roles: ['owner'] },
    tenant: { organizationId: orgId, projectId, teamId: teamA }, actionContext: { requestId: 'themes-eval' } } as AuthorizedActionContext
  const app = Fastify()
  registerCustomThemeRoutes(app, { prisma, requireActorContext: () => actor,
    requireUserActor: () => true } as unknown as RouteDeps)
  registerScopedSettingsRoutes(app, { prisma, requireActorContext: () => actor,
    requireUserActor: () => true } as unknown as RouteDeps)
  try {
    await prisma.organization.create({ data: { id: orgId, name: 'Theme evaluation' } })
    await prisma.user.createMany({ data: [ownerId, adminId, memberId].map((id) => ({ id, email: `${id}@themes.test`, displayName: id })) })
    await prisma.organizationMember.createMany({ data: [ownerId, adminId, memberId].map((userId) => ({
      organizationId: orgId, userId, role: userId === ownerId ? 'owner' : 'member' })) })
    await prisma.project.create({ data: { id: projectId, organizationId: orgId, name: 'Theme project' } })
    await prisma.team.createMany({ data: [teamA, teamB].map((id) => ({ id, projectId, name: id })) })
    await prisma.teamMember.createMany({ data: [ownerId, adminId, memberId].map((userId) => ({ teamId: teamA,
      userId, role: userId === ownerId ? 'owner' : userId === adminId ? 'admin' : 'member' })) })
    const read = async () => {
      const response = await app.inject({ url: '/api/v1/identity/themes' })
      assert.equal(response.statusCode, 200, response.body)
      return response.json().data
    }
    assert.equal((await read()).effectiveDefault, 'nessie')
    assert.equal((await app.inject({ url: '/api/v1/workflows/settings/scoped?keys=appearance.themeCatalog&scope=team' })).statusCode, 403)
    assert.equal((await app.inject({ method: 'PUT', url: '/api/v1/workflows/settings/scoped/appearance.themeCatalog',
      payload: { scope: 'organization', value: {} } })).statusCode, 400)
    await assert.rejects(writeScopedSetting(prisma, { organizationId: orgId, scope: 'organization',
      key: 'appearance.themeCatalog', value: {}, locked: false, updatedByUserId: ownerId }), /only/)
    const archive = new AdmZip(); archive.addFile('theme.json', Buffer.from(JSON.stringify({
      ...exampleCustomTheme(), logos: { organization: 'organization.png', team: 'team.png' },
    })))
    const logo = PNG.sync.write(new PNG({ width: 2, height: 2 }))
    archive.addFile('organization.png', logo); archive.addFile('team.png', logo)
    const upload = async (scope: string) => app.inject({ method: 'POST', url: '/api/v1/identity/themes',
      payload: { scope, archive: archive.toBuffer().toString('base64'), makeDefault: true } })
    actor = { ...actor, actor: { ...actor.actor, actorId: memberId } }
    assert.equal((await read()).canManageTeam, false)
    assert.equal((await upload('team')).statusCode, 403)
    actor = { ...actor, actor: { ...actor.actor, actorId: adminId } }
    assert.equal((await read()).canManageTeam, true)
    assert.equal((await upload('organization')).statusCode, 403)
    assert.equal((await upload('team')).statusCode, 200)
    const teamTheme = (await read()).themes[0]
    assert.equal(teamTheme.logos.organization.width, 2)
    assert.equal(teamTheme.logos.team.height, 2)
    assert.equal((await read()).effectiveDefault, `custom:${teamTheme.id}`)
    actor = { ...actor, actor: { ...actor.actor, actorId: ownerId },
      tenant: { ...actor.tenant, teamId: teamB } } as AuthorizedActionContext
    assert.equal((await read()).themes.length, 0)
    assert.equal((await app.inject({ method: 'DELETE', url: `/api/v1/identity/themes/${teamTheme.id}?scope=team` })).statusCode, 404)
    assert.equal((await app.inject({ method: 'PUT', url: '/api/v1/identity/themes/default',
      payload: { scope: 'team', value: `custom:${teamTheme.id}` } })).statusCode, 404)
    assert.equal((await upload('organization')).statusCode, 200)
    const orgTheme = (await read()).themes[0]
    actor = { ...actor, tenant: { ...actor.tenant, teamId: teamA } } as AuthorizedActionContext
    assert.equal((await read()).themes.length, 2)
    actor = { ...actor, actor: { ...actor.actor, actorId: adminId } }
    assert.equal((await app.inject({ method: 'DELETE', url: `/api/v1/identity/themes/${orgTheme.id}?scope=organization` })).statusCode, 403)
    assert.equal((await app.inject({ method: 'PUT', url: '/api/v1/identity/themes/default',
      payload: { scope: 'organization', value: 'forest' } })).statusCode, 403)
    actor = { ...actor, actor: { ...actor.actor, actorId: ownerId } }
    assert.equal((await app.inject({ method: 'PUT', url: '/api/v1/identity/themes/default',
      payload: { scope: 'team', value: `custom:${orgTheme.id}` } })).statusCode, 200)
    assert.equal((await app.inject({ method: 'DELETE', url: `/api/v1/identity/themes/${orgTheme.id}?scope=organization` })).statusCode, 200)
    assert.equal((await read()).teamDefault, null)
    assert.equal((await read()).organizationDefault, null)
    assert.equal((await read()).effectiveDefault, 'nessie')
    assert.equal((await app.inject({ method: 'DELETE', url: `/api/v1/identity/themes/${teamTheme.id}?scope=team` })).statusCode, 200)
    assert.equal((await read()).themes.length, 0)
  } finally {
    await app.close()
    await prisma.scopedSetting.deleteMany({ where: { organizationId: orgId } })
    await prisma.teamMember.deleteMany({ where: { userId: { in: [ownerId, adminId, memberId] } } })
    await prisma.team.deleteMany({ where: { id: { in: [teamA, teamB] } } })
    await prisma.project.deleteMany({ where: { id: projectId } })
    await prisma.organizationMember.deleteMany({ where: { organizationId: orgId } })
    await prisma.user.deleteMany({ where: { id: { in: [ownerId, adminId, memberId] } } })
    await prisma.organization.deleteMany({ where: { id: orgId } })
    await prisma.$disconnect()
  }
})
