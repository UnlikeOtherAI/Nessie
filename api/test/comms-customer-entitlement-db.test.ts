import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { createMcpSecretResolver, createPgSecretStore } from '@nessie/mcp-manage'

import { registerCommsCustomerAuthorityRoutes } from '../src/sections/comms/routes/comms/customer-authorities.js'
import { registerCommsContactRoutes } from '../src/sections/comms/routes/comms/contacts.js'
import type { RouteDeps } from '../src/routes/types.js'
import { withCustomerAuthorityLock } from '../src/sections/comms/services/comms/customer-authority-lock.js'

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
  const contact = await prisma.commsContact.create({ data: { organizationId: org.id, teamId: visibleTeam.id } })
  const identity = await prisma.commsContactIdentity.create({ data: {
    organizationId: org.id, teamId: visibleTeam.id, contactId: contact.id, provider: 'email',
    senderKey: 'external@example.test', firstSeenAt: new Date(), lastSeenAt: new Date(),
  } })
  const stream = await prisma.commsStream.create({ data: {
    endpointId: endpoint.id, externalStreamId: `thread-${suffix}`, customerAddress: 'external@example.test',
    identityId: identity.id,
  } })
  await prisma.commsConversation.create({ data: {
    organizationId: org.id, topic: 'A customer question',
    streams: { create: { streamId: stream.id } },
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
    config: { mode: 'local', integrations: { deepCrmMcpUrl: 'https://deepcrm.example.test/mcp' } },
    mcpSecretStore: createPgSecretStore(prisma, 'isolated-test-encryption-key', { refPrefix: 'secret_mcp_' }),
  } as unknown as RouteDeps
  await app.register(async (scoped) => {
    registerCommsCustomerAuthorityRoutes(scoped, deps, async ({ accessToken }) =>
      accessToken.startsWith('same-portal') ? '123456' : '987654')
    registerCommsContactRoutes(scoped, deps)
  }, { prefix: '/api/v1/comms' })
  t.after(async () => {
    await app.close()
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })

  const authorities = await app.inject({ method: 'GET', url: '/api/v1/comms/crm-authorities' })
  assert.equal(authorities.statusCode, 200)
  assert.deepEqual(authorities.json().data.teams.map((row: { id: string }) => row.id), [visibleTeam.id])
  assert.deepEqual(authorities.json().data.authorities.map((row: { teamId: string }) => row.teamId), [visibleTeam.id])
  assert.ok(visibleAuthority.id)
  // The per-conversation chooser and its `conversationId` scope are retired
  // (contact-identities/api.md §7); a link now belongs to the contact.
  const retired = await app.inject({
    method: 'GET', url: `/api/v1/comms/crm-authorities?conversationId=${randomUUID()}`,
  })
  assert.equal(retired.statusCode, 400)
  const linkAttempt = await app.inject({
    method: 'PUT', url: `/api/v1/comms/contacts/${contact.id}/record-link`,
    headers: { origin: 'https://app.example.test' },
    payload: { key: {
      provider: 'hubspot', orgId: externalOrgId, teamId: `team-hidden-${suffix}`, recordId: 'outside-record',
    } },
  })
  assert.equal(linkAttempt.statusCode, 403, 'a reader cannot change customer identity')
  assert.equal(linkAttempt.json().error.code, 'CONTACT_FORBIDDEN')
  await prisma.commsEndpointGrant.create({ data: {
    endpointId: endpoint.id, userId: user.id, role: 'manager', grantedByUserId: user.id,
  } })
  const hiddenLinkAttempt = await app.inject({
    method: 'PUT', url: `/api/v1/comms/contacts/${contact.id}/record-link`,
    headers: { origin: 'https://app.example.test' },
    payload: { key: {
      provider: 'hubspot', orgId: externalOrgId, teamId: `team-hidden-${suffix}`, recordId: 'outside-record',
    } },
  })
  assert.equal(hiddenLinkAttempt.statusCode, 404, 'a manager still needs CRM team entitlement')
  assert.ok(hiddenAuthority.id)

  const token = `test-token-${suffix}`
  const store = createPgSecretStore(prisma, 'isolated-test-encryption-key', { refPrefix: 'secret_mcp_' })
  const ref = await store.put({ accessToken: token })
  assert.equal(await createMcpSecretResolver(prisma, 'isolated-test-encryption-key').resolve(ref), token)

  await prisma.commsContactRecordLink.create({ data: {
    contactId: contact.id, authorityId: visibleAuthority.id,
    providerRecordId: 'visible-record', recordType: 'contacts', source: 'manual',
  } })
  actor.actor.roles = ['owner']
  const samePortalToken = `same-portal-replacement-token-${suffix}`
  const rotated = await app.inject({
    method: 'PUT', url: `/api/v1/comms/crm-authorities/${visibleTeam.id}`,
    headers: { origin: 'https://app.example.test' },
    payload: { provider: 'hubspot', accessToken: samePortalToken, dedicatedScopeConfirmed: true },
  })
  assert.equal(rotated.statusCode, 200)
  const afterRotation = await prisma.commsCrmAuthority.findUnique({ where: { id: visibleAuthority.id } })
  assert.equal(afterRotation?.providerAccountId, '123456')
  assert.equal(await createMcpSecretResolver(prisma, 'isolated-test-encryption-key')
    .resolve(afterRotation?.connectionRef ?? ''), samePortalToken)
  const otherPortal = await app.inject({
    method: 'PUT', url: `/api/v1/comms/crm-authorities/${visibleTeam.id}`,
    headers: { origin: 'https://app.example.test' },
    payload: {
      provider: 'hubspot', accessToken: `other-portal-token-${suffix}`, dedicatedScopeConfirmed: true,
    },
  })
  assert.equal(otherPortal.statusCode, 409)
  assert.equal((await prisma.commsCrmAuthority.findUnique({ where: { id: visibleAuthority.id } }))?.connectionRef,
    afterRotation?.connectionRef)
  const switching = await app.inject({
    method: 'PUT', url: `/api/v1/comms/crm-authorities/${visibleTeam.id}`,
    headers: { origin: 'https://app.example.test' },
    payload: { provider: 'deepcrm', objectType: 'person', displayNameAttribute: 'full_name' },
  })
  assert.equal(switching.statusCode, 409)
  assert.equal((await prisma.commsCrmAuthority.findUnique({ where: { id: visibleAuthority.id } }))?.provider, 'hubspot')

  await prisma.commsContactRecordLink.deleteMany({ where: { authorityId: visibleAuthority.id } })
  let acquired!: () => void
  let release!: () => void
  const entered = new Promise<void>((resolve) => { acquired = resolve })
  const held = new Promise<void>((resolve) => { release = resolve })
  const scope = { organizationId: org.id, teamId: visibleTeam.id }
  const linkWrite = withCustomerAuthorityLock(prisma, scope, async (tx) => {
    acquired()
    await held
    await tx.commsContactRecordLink.create({ data: {
      contactId: contact.id, authorityId: visibleAuthority.id,
      providerRecordId: 'concurrent-record', recordType: 'contacts', source: 'manual',
    } })
  })
  await entered
  const attemptedSwitch = withCustomerAuthorityLock(prisma, scope, async (tx) => {
    const count = await tx.commsContactRecordLink.count({ where: { authorityId: visibleAuthority.id } })
    if (count > 0) return 'blocked'
    await tx.commsCrmAuthority.update({ where: { id: visibleAuthority.id }, data: { provider: 'deepcrm' } })
    return 'switched'
  })
  release()
  await linkWrite
  assert.equal(await attemptedSwitch, 'blocked')
  assert.equal((await prisma.commsCrmAuthority.findUnique({ where: { id: visibleAuthority.id } }))?.provider, 'hubspot')
})
