import assert from 'node:assert/strict'
import test from 'node:test'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { prepareLocalFixtureActor } from '../local-human-authority.fixture.js'
import { runConnectorTestTool } from './connectors.js'

const organizationId = '11111111-1111-4111-8111-111111111111'
const userId = '22222222-2222-4222-8222-222222222222'
const instanceId = '33333333-3333-4333-8333-333333333333'
const selectedTeamId = '44444444-4444-4444-8444-444444444444'
const siblingTeamId = '55555555-5555-4555-8555-555555555555'

const fixture = async (admittedTeamId: string) => {
  const catalog = {
    id: 'catalog-fixture', name: 'ordinary-fixture', organizationId, visibility: 'private',
    integratedProducts: [], authMethod: 'api_key',
    authConfig: { method: 'api_key', headerName: 'X-Key', valuePrefix: '' },
    defaultTransportConfig: { transport: 'http', url: 'https://93.184.216.34/mcp' },
    updatedAt: new Date(0),
  }
  const instance = {
    id: instanceId, organizationId, catalogEntryId: catalog.id, catalogEntry: catalog,
    scopeType: 'organization', scopeId: organizationId, credentialRef: 'default-ref',
    transportConfig: {}, updatedAt: new Date(0),
  }
  const principalReads: Array<{ principalType: string; principalId: string }> = []
  const secretRefs: string[] = []
  let transactions = 0
  const connectorModels = {
    mcpServerInstance: { findMany: async () => [], findFirst: async () => instance, findUnique: async () => instance },
    mcpCatalogEntry: { findFirst: async () => catalog },
    mcpServerCredentialOverride: { findUnique: async (args: { where: {
      instanceId_principalType_principalId: { instanceId: string; principalType: string; principalId: string }
    } }) => {
      const principal = args.where.instanceId_principalType_principalId
      assert.equal(principal.instanceId, instanceId)
      principalReads.push({ principalType: principal.principalType, principalId: principal.principalId })
      if (principal.principalType !== 'team') return null
      if (principal.principalId === selectedTeamId) return { credentialRef: 'selected-team-ref' }
      return null
    } },
  }
  const authorityModels = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: {
      findFirst: async () => ({ id: 'active-local-membership' }),
      findUnique: async () => ({ role: 'owner', deactivatedAt: null }),
    },
    user: { findUnique: async () => ({ uoaSub: null }) },
    teamMember: { findMany: async () => [{ teamId: admittedTeamId }] },
    channelMember: { findMany: async () => [] },
    guestSetup: { count: async () => 0 },
    projectMember: { findMany: async () => [] },
    team: { findMany: async () => [{ id: admittedTeamId }],
      findFirst: async () => ({ externalOrgId: null, externalTeamId: null, systemManaged: false }) },
    channel: { findMany: async () => [] }, project: { findMany: async () => [] },
  }
  const tx = {
    ...connectorModels, ...authorityModels,
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      assert.equal(strings.join('?'), 'SELECT id FROM mcp_server_instances WHERE id = ?::uuid FOR UPDATE')
      assert.deepEqual(values, [instanceId])
      return [{ id: instanceId }]
    },
  }
  const prisma = {
    ...connectorModels, ...authorityModels,
    $transaction: async <T>(work: (client: typeof tx) => Promise<T>): Promise<T> => {
      transactions += 1
      return work(tx)
    },
  }
  const context = {
    prisma,
    actorContext: {
      actor: { actorType: 'agent', actorId: 'worker-agent', roles: ['viewer'] },
      tenant: { organizationId, teamId: admittedTeamId },
      actionContext: { requestId: 'admitted-team-probe', effectiveUserId: userId },
    },
    channel: { id: 'channel-fixture', organizationId, owningTeamId: admittedTeamId },
    mcpSecrets: { resolver: { resolve: async (ref: string) => {
      secretRefs.push(ref)
      // End at the real secret boundary, before any manager/network/provider call.
      throw new Error('controlled secret boundary')
    } } },
  } as unknown as BuiltinToolRuntimeContext
  context.actorContext = await prepareLocalFixtureActor(context.prisma, context.actorContext)
  return { context, principalReads, secretRefs, transactions: () => transactions }
}

test('connector_test uses the admitted channel team for credential selection', async () => {
  for (const [teamId, expectedRef] of [[selectedTeamId, 'selected-team-ref'], [siblingTeamId, 'default-ref']] as const) {
    const f = await fixture(teamId)
    const result = await runConnectorTestTool(f.context, { instanceId })
    assert.match(result.outputPreview, /controlled secret boundary/)
    assert.deepEqual(f.secretRefs, [expectedRef])
    assert.deepEqual(f.principalReads.filter((read) => read.principalType === 'team'),
      [{ principalType: 'team', principalId: teamId }])
    assert.deepEqual(f.principalReads[0], { principalType: 'user', principalId: userId })
    assert.equal(f.transactions(), 1, 'the controlled stop precedes any probe-result mutation')
  }
})

test('connector_test without an admitted team stops before credential or probe reads', async () => {
  const f = await fixture(selectedTeamId)
  const unselected = { ...f.context,
    actorContext: { ...f.context.actorContext,
      tenant: { organizationId: f.context.actorContext.tenant.organizationId } },
    channel: { ...f.context.channel, owningTeamId: null },
  }
  await assert.rejects(runConnectorTestTool(unselected, { instanceId }), /no selected team/)
  assert.deepEqual(f.principalReads, [])
  assert.deepEqual(f.secretRefs, [])
  assert.equal(f.transactions(), 0)
})
