import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import type { AgentCardSpec } from '@nessie/schemas'
import { resolveAgentCardSecretPlacements, storeAgentCardSecrets } from '../src/services/agent-card-secret-placement.js'
import { fixture } from '../../packages/dashboard/test/dashboard-authority-fixture.js'
import { createDashboardSource } from '@nessie/dashboard'
import { prepareDashboardCardCredential } from '../src/services/dashboard-card-credential.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
for (const change of ['none', 'revoked', 'expired', 'endpoint'] as const) {
  databaseTest(`credential card actual presser ${change} prepares outside and consumes inside the card transaction`, async t => {
    const f = await fixture(); t.after(f.cleanup)
    const source = await createDashboardSource(f.context, { name: 'Card metrics', origin: 'https://metrics.test',
      transform: 'items', outputColumns: [{ key: 'value', label: 'Value', type: 'number', nullable: false }] },
    { deniedOrigins: [] })
    const input = { organizationId: f.organization.id, teamId: f.team.id, userId: f.user.id,
      sourceActor: f.carried, sourceId: source.id, key: 'credential', value: 'fresh-dummy-token', mode: 'bearer' as const }
    assert.equal(await prepareDashboardCardCredential(f.prisma, { ...input, sourceActor: undefined }), null)
    assert.equal(await prepareDashboardCardCredential(f.prisma, { ...input, teamId: randomUUID() }), null)
    const placements = await resolveAgentCardSecretPlacements(f.prisma, {
      ...input, isOrganizationAdmin: true, browserCloud: { storeSecret: async () => 'unused' },
      secrets: { credential: input.value }, spec: { schemaVersion: 1, title: 'Source credential',
        actions: [], blocks: [{ type: 'secret', key: 'credential', label: 'Credential', destination: {
          kind: 'dashboard_source_credential', sourceId: source.id, mode: 'bearer' } }] } as AgentCardSpec,
    })
    assert.equal(placements.dashboardSource.length, 1)
    const requests = f.requests()
    if (change === 'revoked') await f.prisma.uoaAssuranceCredential.update({ where: { id: f.proofId },
      data: { revokedAt: new Date() } })
    if (change === 'expired') f.advance(60_001)
    if (change === 'endpoint') await f.prisma.dashboardDataSource.update({ where: { id: source.id },
      data: { path: '/changed' } })
    const write = () => f.tx(tx => storeAgentCardSecrets(tx, {
      placements, organizationId: f.organization.id, userId: f.user.id, threadId: randomUUID(),
      card: { id: randomUUID(), agentId: randomUUID() }, encryptionKeyRing: 'isolated-card-test-ring',
      browserCloud: { storeSecret: async () => 'unused' },
      mcpSecretStore: {} as Parameters<typeof storeAgentCardSecrets>[1]['mcpSecretStore'],
      dashboardCredentials: { put: async () => `secret_dashboard_${randomUUID()}`,
        delete: async () => undefined, resolve: async () => null },
    }))
    if (change === 'none') await write()
    else await assert.rejects(write())
    assert.equal(f.requests(), requests, 'no remote authorization inside the card claim transaction')
    const current = await f.prisma.dashboardDataSource.findUniqueOrThrow({ where: { id: source.id } })
    assert.equal(Boolean(current.credentialRef), change === 'none')
  })
}
