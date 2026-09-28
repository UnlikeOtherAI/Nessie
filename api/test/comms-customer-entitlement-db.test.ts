import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { createMcpSecretResolver, createPgSecretStore } from '@nessie/mcp-manage'

import { registerCommsCustomerAuthorityRoutes } from '../src/routes/comms/customer-authorities.js'
import { registerCommsCustomerLinkRoutes } from '../src/routes/comms/customer-links.js'
import type { RouteDeps } from '../src/routes/types.js'
import { withCustomerAuthorityLock } from '../src/services/comms/customer-authority-lock.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('CRM authorities and linked customer rows follow current team entitlement', async (t) => {
  const prisma = new PrismaClient()
  const app = Fastify()
  const suffix = randomUUID()
  const user = await prisma.user.create({ data: {
    displayName: 'Comms customer reader', email: `comms-crm-${suffix}@example.test`,
  } })
  const externalOrgId = `org-${suffix}`
  const externalTeamId = `team-visible-${suffix}`
  const org = await prisma.organization.create({ data: { name: `Comms CRM ${suffix}`, externalOrgId } })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'owner' } })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Customer work' } })
  const visibleTeam = await prisma.team.create({ data: {
    projectId: project.id, name: 'Visible', externalOrgId, externalTeamId,
  } })
  const hiddenTeam = await prisma.team.create({ data: {
    projectId: project.id, name: 'Hidden', externalOrgId, externalTeamId: `team-hidden-${suffix}`,
  } })
  await prisma.teamMember.create({ data: { teamId: visibleTeam.id, userId: user.id, role: 'member' } })
  const visibleAuthority = await prisma.commsCrmAuthority.create({ data: {
    organizationId: org.id, teamId: visibleTeam.id, externalOrgId, externalTeamId,
    provider: 'hubspot', providerAccountId: '123456', connectionRef: 'opaque-visible',
  } })
  const hiddenAuthority = await prisma.commsCrmAuthority.create({ data: {
    organizationId: org.id, teamId: hiddenTeam.id, externalOrgId,
    externalTeamId: `team-hidden-${suffix}`, provider: 'hubspot', connectionRef: 'opaque-hidden',
  } })
  const endpoint = await prisma.commsEndpoint.create({ data: {
    organizationId: org.id, teamId: visibleTeam.id, provider: 'email',
    externalAccountId: `inbox-${suffix}`, label: 'Inbox', address: 'inbox@example.test',
  } })
  const stream = await prisma.commsStream.create({ data: {
    endpointId: endpoint.id, externalStreamId: `thread-${suffix}`, customerAddress: 'external@example.test',
  } })
  const conversation = await prisma.commsConversation.create({ data: {
    organizationId: org.id, topic: 'A customer question',
    streams: { create: { streamId: stream.id } },
  } })
  await prisma.commsCustomerLink.create({ data: {
    conversationId: conversation.id, authorityId: hiddenAuthority.id,
    providerRecordId: 'outside-record', recordType: 'contacts',
  } })
  const actor = {
    actor: { actorType: 'user', actorId: user.id, roles: ['member'] },
    tenant: { organizationId: org.id },
    actionContext: { requestId: suffix, uoaTeamRoles: { [externalTeamId]: 'member' } },
  }
  const deps = {
    prisma, encryptionKeyRing: 'isolated-test-encryption-key', requireActorContext: () => actor,
    requireUserActor: () => true,
    parseHeaderValue: (value: string | undefined) => value,
    isJsonContentType: () => true,
    allowedCorsOrigins: new Set(['https://app.example.test']),
    config: { mode: 'local' },
    mcpSecretStore: createPgSecretStore(prisma, 'isolated-test-encryption-key', { refPrefix: 'secret_mcp_' }),
  } as unknown as RouteDeps
  registerCommsCustomerAuthorityRoutes(app, deps, async ({ accessToken }) =>
    accessToken.startsWith('same-portal') ? '123456' : '987654')
  registerCommsCustomerLinkRoutes(app, deps)
  t.after(async () => {
    await app.close()
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })

  const authorities = await app.inject({ method: 'GET', url: '/api/comms/crm-authorities' })
  assert.equal(authorities.statusCode, 200)
  assert.deepEqual(authorities.json().data.teams.map((row: { id: string }) => row.id), [visibleTeam.id])
  assert.deepEqual(authorities.json().data.authorities.map((row: { teamId: string }) => row.teamId), [visibleTeam.id])
  assert.ok(visibleAuthority.id)
  const scoped = await app.inject({
    method: 'GET', url: `/api/comms/crm-authorities?conversationId=${conversation.id}`,
  })
  assert.equal(scoped.statusCode, 200)
  assert.deepEqual(scoped.json().data.teams.map((row: { id: string }) => row.id), [visibleTeam.id])
  assert.equal(scoped.json().data.canLink, false)
  const links = await app.inject({ method: 'GET', url: `/api/comms/conversations/${conversation.id}/customer-links` })
  assert.equal(links.statusCode, 200)
  assert.deepEqual(links.json().data.links.map((row: { status: string }) => row.status), ['restricted'])
  const linkAttempt = await app.inject({
    method: 'POST', url: `/api/comms/conversations/${conversation.id}/customer-links`,
    headers: { origin: 'https://app.example.test' },
    payload: { key: {
      provider: 'hubspot', orgId: externalOrgId, teamId: `team-hidden-${suffix}`, recordId: 'outside-record',
    } },
  })
  assert.equal(linkAttempt.statusCode, 403, 'a reader cannot change customer identity')
  await prisma.commsEndpointGrant.create({ data: {
    endpointId: endpoint.id, userId: user.id, role: 'manager', grantedByUserId: user.id,
  } })
  const managerScope = await app.inject({
    method: 'GET', url: `/api/comms/crm-authorities?conversationId=${conversation.id}`,
  })
  assert.equal(managerScope.json().data.canLink, true)
  const hiddenLinkAttempt = await app.inject({
    method: 'POST', url: `/api/comms/conversations/${conversation.id}/customer-links`,
    headers: { origin: 'https://app.example.test' },
    payload: { key: {
      provider: 'hubspot', orgId: externalOrgId, teamId: `team-hidden-${suffix}`, recordId: 'outside-record',
    } },
  })
  assert.equal(hiddenLinkAttempt.statusCode, 404, 'a manager still needs CRM team entitlement')

  const token = `test-token-${suffix}`
  const store = createPgSecretStore(prisma, 'isolated-test-encryption-key', { refPrefix: 'secret_mcp_' })
  const ref = await store.put({ accessToken: token })
  assert.equal(await createMcpSecretResolver(prisma, 'isolated-test-encryption-key').resolve(ref), token)

  await prisma.commsCustomerLink.create({ data: {
    conversationId: conversation.id, authorityId: visibleAuthority.id,
    providerRecordId: 'visible-record', recordType: 'contacts',
  } })
  actor.actor.roles = ['owner']
  const samePortalToken = `same-portal-replacement-token-${suffix}`
  const rotated = await app.inject({
    method: 'PUT', url: `/api/comms/crm-authorities/${visibleTeam.id}`,
    headers: { origin: 'https://app.example.test' },
    payload: { provider: 'hubspot', accessToken: samePortalToken, dedicatedScopeConfirmed: true },
  })
  assert.equal(rotated.statusCode, 200)
  const afterRotation = await prisma.commsCrmAuthority.findUnique({ where: { id: visibleAuthority.id } })
  assert.equal(afterRotation?.providerAccountId, '123456')
  assert.equal(await createMcpSecretResolver(prisma, 'isolated-test-encryption-key')
    .resolve(afterRotation?.connectionRef ?? ''), samePortalToken)
  const otherPortal = await app.inject({
    method: 'PUT', url: `/api/comms/crm-authorities/${visibleTeam.id}`,
    headers: { origin: 'https://app.example.test' },
    payload: {
      provider: 'hubspot', accessToken: `other-portal-token-${suffix}`, dedicatedScopeConfirmed: true,
    },
  })
  assert.equal(otherPortal.statusCode, 409)
  assert.equal((await prisma.commsCrmAuthority.findUnique({ where: { id: visibleAuthority.id } }))?.connectionRef,
    afterRotation?.connectionRef)
  const switching = await app.inject({
    method: 'PUT', url: `/api/comms/crm-authorities/${visibleTeam.id}`,
    headers: { origin: 'https://app.example.test' },
    payload: { provider: 'deepcrm', objectType: 'person', displayNameAttribute: 'full_name' },
  })
  assert.equal(switching.statusCode, 409)
  assert.equal((await prisma.commsCrmAuthority.findUnique({ where: { id: visibleAuthority.id } }))?.provider, 'hubspot')

  await prisma.commsCustomerLink.deleteMany({ where: { authorityId: visibleAuthority.id } })
  let acquired!: () => void
  let release!: () => void
  const entered = new Promise<void>((resolve) => { acquired = resolve })
  const held = new Promise<void>((resolve) => { release = resolve })
  const scope = { organizationId: org.id, teamId: visibleTeam.id }
  const linkWrite = withCustomerAuthorityLock(prisma, scope, async (tx) => {
    acquired()
    await held
    await tx.commsCustomerLink.create({ data: {
      conversationId: conversation.id, authorityId: visibleAuthority.id,
      providerRecordId: 'concurrent-record', recordType: 'contacts',
    } })
  })
  await entered
  const attemptedSwitch = withCustomerAuthorityLock(prisma, scope, async (tx) => {
    const count = await tx.commsCustomerLink.count({ where: { authorityId: visibleAuthority.id } })
    if (count > 0) return 'blocked'
    await tx.commsCrmAuthority.update({ where: { id: visibleAuthority.id }, data: { provider: 'deepcrm' } })
    return 'switched'
  })
  release()
  await linkWrite
  assert.equal(await attemptedSwitch, 'blocked')
  assert.equal((await prisma.commsCrmAuthority.findUnique({ where: { id: visibleAuthority.id } }))?.provider, 'hubspot')
})
