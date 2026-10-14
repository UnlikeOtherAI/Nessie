import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { healthcheckInstance } from '../src/index.js'
import { baseInstance, makeFakeManagerFactory, PROBE_USER_ID } from './mcp-instance-fixture.js'

test('a selected-team probe uses its override while absent and sibling contexts retain their own chain', async () => {
  const instance = { ...baseInstance, credentialRef: 'default-ref' }
  const catalog = { authMethod: 'api_key',
    authConfig: { method: 'api_key', headerName: 'X-Key', valuePrefix: '' },
    defaultTransportConfig: { transport: 'http', url: 'https://93.184.216.34/mcp' } }
  const resolvedRefs: string[] = []
  const prisma = {
    mcpServerInstance: { findFirst: async () => instance,
      findUnique: async () => ({ ...instance, catalogEntry: catalog }) },
    mcpCatalogEntry: { findFirst: async () => catalog },
    mcpServerCredentialOverride: { findUnique: async (args: { where: {
      instanceId_principalType_principalId: { principalType: string; principalId: string }
    } }) => {
      const principal = args.where.instanceId_principalType_principalId
      return principal.principalType === 'team' && principal.principalId === 'team-a'
        ? { credentialRef: 'team-a-ref' } : null
    } },
  } as unknown as PrismaClient
  for (const probeTeamId of ['team-a', undefined, 'team-b']) {
    const result = await healthcheckInstance(prisma, 'org-1', instance.id, {
      probeUserId: PROBE_USER_ID, probeTeamId,
      secretResolver: { resolve: async (ref) => { resolvedRefs.push(ref); return 'synthetic-probe-key' } },
      managerFactory: makeFakeManagerFactory({}).factory,
    })
    assert.equal(result.healthy, true)
  }
  assert.deepEqual(resolvedRefs, ['team-a-ref', 'default-ref', 'default-ref'])
})
