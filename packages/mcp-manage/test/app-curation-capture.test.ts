import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { McpClientManager } from '@nessie/mcp-client'
import { capturePublicAppContent } from '../src/apps/app-curation-capture.js'
import { appConfigurationIdentity, appContentSnapshot, type AppSnapshotRow } from '../src/apps/app-curation-snapshot.js'

const rowOf = (): AppSnapshotRow => ({ id: '71000000-0000-4000-8000-000000000001', organizationId: null,
  name: 'public-tools', label: 'Public tools', displayName: null, description: 'Read records', shortDescription: null,
  longDescription: null, vendor: null, primaryCategory: 'other', categories: [], tags: [], aliases: [],
  websiteUrl: null, documentationUrl: null, repositoryUrl: null, purposeDescriptor: null,
  protocol: 'http', authMethod: 'none', authConfig: { method: 'none' },
  defaultTransportConfig: { transport: 'http', url: 'https://93.184.216.34/mcp' }, registryVersion: '1',
  contentOrigin: null, endorsedDigest: null, activeContentReviewId: null, contentCapabilitySnapshot: null })
const actor = { tenant: { organizationId: 'org' }, actor: { actorType: 'user', actorId: 'operator', roles: [] },
  actionContext: {} } as unknown as AuthorizedActionContext
const prisma = { user: { findUnique: async () => ({ superAdmin: true }) } } as unknown as PrismaClient

test('successful explicit public discovery supplies fresh complete metadata and closes its connection', async () => {
  const row = rowOf(), calls = { closed: 0 }
  const descriptors = [{ name: 'read', description: 'Fresh public instructions', inputSchema: { type: 'object' } }]
  const manager = { open: async () => 'connection', close: async () => { calls.closed++ },
    closeAll: async () => undefined, discoverCompleteMetadata: async () => ({ tools: descriptors,
      resources: [], resourceTemplates: [], prompts: [], complete: true, error: null }),
  } as unknown as McpClientManager
  const captured = await capturePublicAppContent(prisma, actor, row, { managerFactory: () => manager })
  assert.equal(captured?.complete, true)
  assert.deepEqual(captured?.tools, descriptors)
  assert.deepEqual(captured?.configuration, appConfigurationIdentity(row))
  assert.equal(calls.closed, 1)
  const snapshot = appContentSnapshot({ ...row, contentCapabilitySnapshot: captured as AppSnapshotRow['contentCapabilitySnapshot'] })
  assert.equal(snapshot.dependenciesComplete, true)
})

test('a failed same-configuration public refresh returns no complete evidence', async () => {
  const row = rowOf()
  row.contentCapabilitySnapshot = { configuration: appConfigurationIdentity(row), complete: true,
    tools: [{ name: 'old', inputSchema: { type: 'object' } }], resources: [], resourceTemplates: [], prompts: [] }
  assert.equal(appContentSnapshot(row).dependenciesComplete, true)
  const manager = { open: async () => { throw new Error('Public metadata endpoint unavailable') },
    closeAll: async () => undefined } as unknown as McpClientManager
  assert.equal(await capturePublicAppContent(prisma, actor, row, { managerFactory: () => manager }), null)
})
