import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { AuthorizedActionContextSchema, DEFAULT_BROWSER_HOMEPAGE, personDmKey } from '@nessie/schemas'
import { AgentAccessUnavailableError } from '@nessie/runtime'
import { hasBrowserTeamMembership } from '@nessie/browser-cloud'
import { registerBrowserCloudDirectRoutes } from '../src/routes/browser-cloud-direct.js'
import { registerBrowserCloudControlRoutes } from '../src/routes/browser-cloud-controls.js'
import { registerBrowserCloudViewerRoutes } from '../src/routes/browser-cloud-viewer.js'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import { createCanonicalUoaAuthorityFixture } from './fixtures/canonical-uoa-authority.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('UOA direct team browser and confirmed sign-in use original custody with no membership mirrors', async t => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { externalOrgId: randomUUID(), name: null } })
  const user = await prisma.user.create({ data: { uoaSub: null, email: null, displayName: null } })
  await prisma.user.update({ where: { id: user.id }, data: { uoaSub: `uoa-${user.id}` } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  const makeTeam = async () => {
    const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Browser team' } })
    const team = await prisma.team.create({ data: { projectId: project.id, externalOrgId: organization.externalOrgId,
      externalTeamId: randomUUID(), name: null } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    const channel = await prisma.channel.create({ data: { organizationId: organization.id, projectId: project.id,
      teamId: team.id, type: 'dm', visibility: 'private', label: 'Your conversation',
      dmKey: personDmKey({ organizationId: organization.id, teamId: team.id, userIds: [user.id, user.id] }),
      members: { create: { userId: user.id } } } })
    return { ...team, threadId: (await prisma.thread.create({ data: { channelId: channel.id } })).id }
  }
  const team = await makeTeam()
  const otherTeam = await makeTeam()
  const authority = await createCanonicalUoaAuthorityFixture(prisma, { externalOrgId: organization.externalOrgId!,
    teams: [team, otherTeam].map(value => ({ externalTeamId: value.externalTeamId!, name: 'Canonical team' })) },
  [{ id: user.id, name: 'Current person', role: 'admin' }])
  t.after(() => authority.close())
  const identity = authority.identityFor(user.id, team.externalTeamId!)
  const prepared = await authority.prepare(AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: user.id },
    tenant: { organizationId: organization.id, teamId: team.id },
    actionContext: { requestId: 'direct-browser-authority', uoaIdentity: identity },
  }))
  assert.ok(prepared.actorContext)
  let actor = prepared.actorContext
  const account = await prisma.cloudBrowserConnection.create({ data: { organizationId: organization.id,
    scope: 'team', teamId: team.id, createdByUserId: user.id, apiKeyRef: `fixture-${randomUUID()}` } })
  const store = await prisma.agentBrowser.create({ data: { organizationId: organization.id, teamId: team.id,
    kind: 'team', connectionId: account.id, browserbaseContextId: `fixture-${randomUUID()}` } })
  const browser = await prisma.cloudBrowser.create({ data: { organizationId: organization.id,
    connectionId: account.id, agentBrowserId: store.id, sessionKind: 'team', status: 'active',
    interactionTransport: 'mediated', browserbaseSessionId: `fixture-${randomUUID()}`,
    expiresAt: new Date(Date.now() + 600_000) } })
  const session = await prisma.cloudBrowserSession.create({ data: { organizationId: organization.id,
    browserId: browser.id, threadId: team.threadId, agentId: null, runId: null, requestedByUserId: user.id,
    sessionKind: 'team', status: 'active', expiresAt: browser.expiresAt } })
  const app = Fastify()
  t.after(() => app.close())
  registerApiErrorHandler(app)
  const deps = { prisma, personDisplays: authority.personDisplays, requireActorContext: () => actor,
    requireUserActor: () => true }
  registerBrowserCloudDirectRoutes(app, { deps, operations: { homepageFor: async () => DEFAULT_BROWSER_HOMEPAGE },
    secretResolver: { resolve: async () => null }, sendCloudBrowserError: () => false } as never)
  registerBrowserCloudViewerRoutes(app, deps as never)
  registerBrowserCloudControlRoutes(app, { deps, operations: {} } as never)
  const face = (id = team.threadId) => app.inject({ method: 'GET', url: `/api/v1/executors/threads/${id}/browser/direct?session=team` })
  const detail = () => app.inject({ method: 'GET', url: `/api/v1/executors/browser-sessions/${session.id}` })
  const control = (confirmed = false) => app.inject({ method: 'POST',
    url: `/api/v1/executors/browser-sessions/${session.id}/control`, payload: { sharedWithTeamConfirmed: confirmed } })
  const visible = await face()
  assert.equal(visible.statusCode, 200, visible.body)
  assert.equal(visible.json().data.hasBrowser, true)
  assert.equal((await face(otherTeam.threadId)).statusCode, 404)
  const own = await detail()
  assert.equal(own.statusCode, 200, own.body)
  assert.equal(own.json().data.canControl, true)
  const unconfirmed = await control()
  assert.equal(unconfirmed.statusCode, 409, unconfirmed.body)
  assert.equal(unconfirmed.json().error.code, 'CLOUD_BROWSER_TEAM_SHARE_UNCONFIRMED')
  assert.equal(await prisma.agentBrowserLogin.count({ where: { agentBrowserId: store.id } }), 0)
  const unclaimed = await prisma.cloudBrowserSession.findUniqueOrThrow({ where: { id: session.id } })
  assert.equal(unclaimed.controlledByUserId, null)
  const confirmed = await control(true)
  assert.equal(confirmed.statusCode, 200, confirmed.body)
  const login = await prisma.agentBrowserLogin.findFirstOrThrow({ where: { agentBrowserId: store.id } })
  assert.equal(login.userId, user.id)
  assert.ok(login.teamShareConfirmedAt)
  assert.equal((await detail()).json().data.viewerMode, 'controller')
  actor = JSON.parse(JSON.stringify(actor))
  const copied = await face()
  assert.equal(copied.statusCode, 503, copied.body)
  assert.equal(copied.json().error.code, 'UOA_AUTHORIZATION_UNAVAILABLE')
  assert.equal((await control(true)).statusCode, 503)
  await assert.rejects(hasBrowserTeamMembership(prisma, { organizationId: organization.id, teamId: team.id,
    userId: user.id, sourceActor: actor }), error => error instanceof AgentAccessUnavailableError)
  actor = prepared.actorContext
  assert.equal(await hasBrowserTeamMembership(prisma, { organizationId: organization.id, teamId: otherTeam.id,
    userId: user.id, sourceActor: actor }), false, 'original authority cannot be retargeted to another team')
  await prisma.uoaAssuranceCredential.update({ where: { id: identity.assuranceCredentialId },
    data: { revokedAt: new Date() } })
  assert.equal((await face()).statusCode, 404)
  assert.equal((await detail()).statusCode, 404)
  assert.equal((await control(true)).statusCode, 404)
  assert.equal(await prisma.agentBrowserLogin.count({ where: { agentBrowserId: store.id } }), 1)
  assert.equal(await prisma.organizationMember.count({ where: { organizationId: organization.id } }), 0)
  assert.equal(await prisma.teamMember.count({ where: { teamId: { in: [team.id, otherTeam.id] } } }), 0)
})
