import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import type { AgentCardSpec } from '@nessie/schemas'
import { resolveAgentCardSecretPlacements, storeAgentCardSecrets } from '../src/services/agent-card-secret-placement.js'
import { cleanupWaitingCard, seedWaitingCard } from './agent-card-waiting-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('dashboard credential cards preserve the selected team through the masked placement', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedWaitingCard(prisma)
  t.after(async () => { await cleanupWaitingCard(prisma, seed); await prisma.$disconnect() })
  const source = await prisma.dashboardDataSource.create({ data: {
    organizationId: seed.organization.id, teamId: seed.team.id, name: 'Test source', createdByType: 'user', createdBy: seed.user.id,
    authorityUserId: seed.user.id, origin: 'https://synthetic.example', path: '/', outputColumns: [],
  } })
  const spec: AgentCardSpec = { schemaVersion: 1, title: 'Connect source', actions: [], blocks: [{
    type: 'secret', key: 'credential', label: 'Credential',
    destination: { kind: 'dashboard_source_credential', sourceId: source.id, mode: 'bearer' },
  }] }
  const placements = await resolveAgentCardSecretPlacements(prisma, {
    browserCloud: {} as never, isOrganizationAdmin: true, organizationId: seed.organization.id,
    teamId: seed.team.id, userId: seed.user.id, secrets: { credential: 'synthetic-credential' }, spec,
  })
  let writes = 0
  const outcomes = await prisma.$transaction((tx) => storeAgentCardSecrets(tx, {
    browserCloud: {} as never, card: { id: seed.card.id, agentId: seed.agent.id },
    dashboardCredentials: { put: async () => { writes += 1; return 'secret_dashboard_fixture' }, delete: async () => {} },
    encryptionKeyRing: {} as never, mcpSecretStore: {} as never,
    organizationId: seed.organization.id, placements, threadId: seed.thread.id, userId: seed.user.id,
  }))
  assert.equal(writes, 1)
  assert.equal((await prisma.dashboardDataSource.findUniqueOrThrow({ where: { id: source.id } })).credentialRef,
    'secret_dashboard_fixture')
  assert.ok(!JSON.stringify(outcomes).includes('synthetic-credential'))
  await assert.rejects(resolveAgentCardSecretPlacements(prisma, {
    browserCloud: {} as never, isOrganizationAdmin: true, organizationId: seed.organization.id,
    teamId: '00000000-0000-4000-8000-000000000999', userId: seed.user.id,
    secrets: { credential: 'synthetic-credential' }, spec,
  }), /no longer exists/)
  assert.equal(writes, 1)
})

dbTest('a stale local administrator role cannot widen connector-card reach after live downgrade', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedWaitingCard(prisma)
  t.after(async () => { await cleanupWaitingCard(prisma, seed); await prisma.$disconnect() })
  await prisma.organizationMember.update({
    where: { organizationId_userId: { organizationId: seed.organization.id, userId: seed.user.id } },
    data: { role: 'owner' },
  })
  const catalog = await prisma.mcpCatalogEntry.create({ data: { organizationId: seed.organization.id,
    name: `card-${seed.card.id}`, label: 'Card fixture', description: '', protocol: 'http',
    authMethod: 'api_key', authConfig: {}, defaultTransportConfig: {}, createdBy: seed.user.id } })
  const instance = await prisma.mcpServerInstance.create({ data: { organizationId: seed.organization.id,
    catalogEntryId: catalog.id, scopeType: 'project', scopeId: seed.team.projectId, installedBy: seed.user.id } })
  const spec: AgentCardSpec = { schemaVersion: 1, title: 'Connect', actions: [], blocks: [{
    type: 'secret', key: 'credential', label: 'Credential',
    destination: { kind: 'connector_credential', instanceId: instance.id },
  }] }
  await assert.rejects(resolveAgentCardSecretPlacements(prisma, {
    browserCloud: {} as never, isOrganizationAdmin: false, organizationId: seed.organization.id,
    teamId: seed.team.id, userId: seed.user.id, secrets: { credential: 'synthetic-credential' }, spec,
  }), /do not have access/)
})
