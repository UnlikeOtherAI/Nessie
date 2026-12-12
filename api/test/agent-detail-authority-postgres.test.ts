import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { isAgentAccessibleToActor } from '@nessie/runtime'
import Fastify from 'fastify'
import { registerAgentIndexRoutes } from '../src/routes/agent-index.js'
import { registerBrowserCloudConnectionRoutes } from '../src/routes/browser-cloud-connections.js'
import { registerBrowserCloudAgentRoutes } from '../src/routes/browser-cloud-agent.js'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import type { RouteDeps } from '../src/routes/types.js'
import { createCanonicalUoaAuthorityFixture } from './fixtures/canonical-uoa-authority.js'
import { createServerContext } from '../src/lib/server-context.js'
import { disconnectPrismaClient } from '@nessie/db'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('an unbound local installation keeps its live membership browser availability read', async t => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: 'Local browser test' } })
  const user = await prisma.user.create({ data: { email: `${randomUUID()}@example.test`, displayName: 'Local owner' } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id, role: 'owner' } })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Local workspace' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Local team' } })
  const actor = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: user.id, roles: ['owner'] },
    tenant: { organizationId: organization.id, teamId: team.id },
    actionContext: { requestId: 'local-browser-directory' },
  })
  const app = Fastify()
  t.after(() => app.close())
  const authorityChecks = createServerContext()
  t.after(() => disconnectPrismaClient())
  registerBrowserCloudConnectionRoutes(app, { prisma, requireActorContext: () => actor,
    requireUserActor: authorityChecks.requireUserActor, requireSuperAdmin: authorityChecks.requireSuperAdmin } as unknown as RouteDeps)
  const response = await app.inject({ method: 'GET', url: '/api/v1/executors/browser-cloud/availability' })
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(response.json().data.available, false)
  const agent = await prisma.agent.create({ data: { organizationId: organization.id, teamId: team.id,
    visibility: 'team', name: 'Local helper' } })
  assert.equal(await isAgentAccessibleToActor(prisma, actor, agent.id), true)
  await prisma.organizationMember.delete({ where: { organizationId_userId: {
    organizationId: organization.id, userId: user.id,
  } } })
  assert.equal(await isAgentAccessibleToActor(prisma, actor, agent.id), false)
  assert.equal((await app.inject({ method: 'GET', url: '/api/v1/executors/browser-cloud/availability' })).statusCode, 500)
})

databaseTest('a listed UOA agent opens with original authority; copied, revoked and foreign-team reads stay closed', async t => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { externalOrgId: randomUUID(), name: null } })
  const user = await prisma.user.create({ data: { uoaSub: null, email: null, displayName: null } })
  await prisma.user.update({ where: { id: user.id }, data: { uoaSub: `uoa-${user.id}` } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Product workspace' } })
  const team = await prisma.team.create({ data: { projectId: project.id, externalOrgId: organization.externalOrgId,
    externalTeamId: randomUUID(), name: null } })
  const otherTeam = await prisma.team.create({ data: { projectId: project.id, externalOrgId: organization.externalOrgId,
    externalTeamId: randomUUID(), name: null } })
  const authority = await createCanonicalUoaAuthorityFixture(prisma, {
    externalOrgId: organization.externalOrgId!, teams: [
      { externalTeamId: team.externalTeamId!, name: 'Selected team' },
      { externalTeamId: otherTeam.externalTeamId!, name: 'Other team' },
    ],
  }, [{ id: user.id, name: 'Current administrator', role: 'admin' }])
  t.after(() => authority.close())
  const identity = authority.identityFor(user.id, team.externalTeamId!)
  const prepared = await authority.prepare(AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: user.id },
    tenant: { organizationId: organization.id, teamId: team.id },
    actionContext: { requestId: 'agent-detail-authority', uoaIdentity: identity },
  }))
  assert.ok(prepared.actorContext)
  let actor = prepared.actorContext
  const agent = await prisma.agent.create({ data: { organizationId: organization.id, teamId: team.id,
    visibility: 'team', name: 'Sales Guy' } })
  const foreignAgent = await prisma.agent.create({ data: { organizationId: organization.id, teamId: otherTeam.id,
    visibility: 'team', name: 'Other team agent' } })
  const privateAgent = await prisma.agent.create({ data: { organizationId: organization.id, teamId: team.id,
    visibility: 'private', ownerUserId: user.id, name: 'Private helper' } })
  const app = Fastify()
  t.after(() => app.close())
  registerApiErrorHandler(app)
  registerAgentIndexRoutes(app, { prisma, personDisplays: authority.personDisplays,
    requireActorContext: () => actor } as unknown as RouteDeps)
  const authorityChecks = createServerContext()
  t.after(() => disconnectPrismaClient())
  registerBrowserCloudConnectionRoutes(app, { prisma, requireUserActor: authorityChecks.requireUserActor,
    requireSuperAdmin: authorityChecks.requireSuperAdmin, requireActorContext: () => actor } as unknown as RouteDeps)
  registerBrowserCloudAgentRoutes(app, {
    deps: { prisma, personDisplays: authority.personDisplays, requireActorContext: () => actor,
      isAgentAccessibleToActor: (current, id) => isAgentAccessibleToActor(prisma, current, id),
    } as RouteDeps & { dashboardCredentials: never },
    sendCloudBrowserError: () => false,
  })
  const browserAccount = await prisma.cloudBrowserConnection.create({ data: {
    organizationId: organization.id, scope: 'team', teamId: team.id,
    createdByUserId: user.id, apiKeyRef: `fixture-${randomUUID()}`,
  } })
  const foreignBrowserAccount = await prisma.cloudBrowserConnection.create({ data: {
    organizationId: organization.id, scope: 'team', teamId: otherTeam.id,
    createdByUserId: user.id, apiKeyRef: `fixture-${randomUUID()}`,
  } })
  const browsers = () => app.inject({ method: 'GET', url: '/api/v1/executors/browser-cloud/availability' })
  const read = (id: string) => app.inject({ method: 'GET', url: `/api/v1/agents/${id}` })
  const browser = (id: string) => app.inject({ method: 'GET', url: `/api/v1/executors/agents/${id}/browser` })
  const listed = await app.inject({ method: 'GET', url: '/api/v1/agents?listTab=shared' })
  assert.equal(listed.statusCode, 200, listed.body)
  assert.deepEqual(listed.json().data.map((row: { id: string }) => row.id), [agent.id])
  const detail = await read(agent.id)
  assert.equal(detail.statusCode, 200, detail.body)
  assert.equal(detail.json().data.id, agent.id)
  assert.equal(detail.json().data.browserEnabled, false)
  assert.equal((await browser(agent.id)).statusCode, 404, 'the browser grant remains required')
  await prisma.agent.update({ where: { id: agent.id }, data: { toolPolicy: { browser_open: true } } })
  const browserStatus = await browser(agent.id)
  assert.equal(browserStatus.statusCode, 200, browserStatus.body)
  assert.deepEqual(browserStatus.json().data, { browser: null })
  const ownBrowser = await prisma.agentBrowser.create({ data: { organizationId: organization.id,
    teamId: team.id, kind: 'team', connectionId: browserAccount.id, browserbaseContextId: `fixture-${randomUUID()}` } })
  await prisma.agentBrowser.create({ data: { organizationId: organization.id,
    teamId: otherTeam.id, kind: 'team', connectionId: foreignBrowserAccount.id,
    browserbaseContextId: `fixture-${randomUUID()}` } })
  const populatedStatus = await browser(agent.id)
  assert.equal(populatedStatus.statusCode, 200, populatedStatus.body)
  assert.equal(populatedStatus.json().data.browser.id, ownBrowser.id)
  assert.equal(populatedStatus.json().data.browser.connectionScope, 'team')
  assert.equal(populatedStatus.json().data.browser.loginStatus, 'unsigned')
  assert.ok(!populatedStatus.body.includes('browserbaseContextId'))
  await prisma.agent.update({ where: { id: foreignAgent.id }, data: { toolPolicy: { browser_open: true } } })
  assert.equal((await browser(foreignAgent.id)).statusCode, 404)
  const connections = await browsers()
  assert.equal(connections.statusCode, 200, connections.body)
  assert.equal(connections.json().data.available, false, 'legacy team keys never make the platform available')
  assert.equal((await app.inject({ method: 'GET', url: '/api/v1/executors/browser-cloud/connections' })).statusCode, 403,
    'an organisation administrator cannot manage provider credentials')
  assert.ok(!connections.body.includes('apiKeyRef'), 'connection discovery never returns stored credential references')
  assert.equal((await read(privateAgent.id)).statusCode, 200, 'the original owner can open their private agent')
  assert.equal((await read(foreignAgent.id)).statusCode, 404, 'administrator access stays inside the selected team')
  assert.equal((await read(randomUUID())).statusCode, 404)
  assert.equal((await app.inject({ method: 'GET', url: '/api/v1/agents/not-a-uuid' })).statusCode, 400)
  actor = JSON.parse(JSON.stringify(actor))
  const copiedBrowser = await browser(agent.id)
  assert.equal(copiedBrowser.statusCode, 503, copiedBrowser.body)
  assert.equal(copiedBrowser.json().error.code, 'UOA_AUTHORIZATION_UNAVAILABLE')
  assert.equal((await read(agent.id)).statusCode, 404, 'a serialized actor has no original custody')
  assert.equal((await browsers()).statusCode, 500, 'copied authority cannot disclose browser accounts')
  actor = prepared.actorContext
  await prisma.uoaAssuranceCredential.update({ where: { id: identity.assuranceCredentialId },
    data: { revokedAt: new Date() } })
  assert.equal((await read(agent.id)).statusCode, 404, 'revocation closes a previously readable agent')
  assert.equal((await browser(agent.id)).statusCode, 404, 'revocation closes the browser status read too')
  assert.equal((await browsers()).statusCode, 500, 'revocation closes browser account discovery too')
  assert.equal(await prisma.organizationMember.count({ where: { organizationId: organization.id } }), 0)
  assert.equal(await prisma.teamMember.count({ where: { teamId: team.id } }), 0)
})
