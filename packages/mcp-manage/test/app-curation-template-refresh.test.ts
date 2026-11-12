import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { McpClientManager } from '@nessie/mcp-client'
import { captureConnectionCapabilities } from '../src/apps/app-capabilities.js'
import type { McpInstanceRow } from '../src/mcp-instances.js'
import { localOAuthStanding } from './oauth-local-authority-fixture.js'

const template = (description: string) => ({ uriTemplate: 'https://example.test/{record}', description })
const descriptors = [{ name: 'read', inputSchema: { type: 'object' } }]
const fixture = (reviewed: boolean) => {
  const writes: Record<string, unknown>[] = [], counts = { templates: 0 }
  const instanceWrites: Record<string, unknown>[] = []
  const instance = { id: 'instance', catalogEntryId: 'catalog', organizationId: 'org', scopeType: 'user',
    scopeId: 'member', credentialRef: null, transportConfig: {} } as McpInstanceRow
  const entry = { id: 'catalog', authMethod: 'none', authConfig: { method: 'none' },
    defaultTransportConfig: { transport: 'http', url: 'https://93.184.216.34/mcp' },
    contentCapabilitySnapshot: reviewed ? { tools: descriptors, resources: [], prompts: [],
      resourceTemplates: [template('Read the record')], complete: true } : null }
  const prisma = { ...localOAuthStanding('org', 'member', 'team'), mcpCatalogEntry: {
    findFirst: async () => entry,
    updateMany: async (write: Record<string, unknown>) => { writes.push(write); return { count: 1 } },
    update: async () => entry,
  }, mcpServerHealth: { upsert: async () => ({}) },
  mcpServerInstance: { findUnique: async () => instance,
    updateMany: async (write: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      assert.deepEqual(write.where, { id: 'instance', organizationId: 'org', scopeType: 'user', scopeId: 'member',
        transportConfig: { equals: {} }, transportSecretRef: null })
      instanceWrites.push(write.data)
      return { count: 1 }
    } },
  mcpServerCredentialOverride: { findUnique: async () => null },
  } as unknown as PrismaClient
  const manager = { open: async () => 'connection', close: async () => undefined, closeAll: async () => undefined,
    serverCapabilities: () => ({ tools: true, resources: true, prompts: false }),
    listTools: async () => descriptors, listResources: async () => [], listPrompts: async () => [],
    listResourceTemplates: async () => { counts.templates++; return [template('Changed private instruction')] },
    readResource: () => { throw new Error('Resource contents must not be read') },
    getPrompt: () => { throw new Error('Prompts must not be invoked') },
  } as unknown as McpClientManager
  const actorContext = { tenant: { organizationId: 'org', teamId: 'team' },
    actor: { actorType: 'user', actorId: 'member', roles: [] },
    actionContext: {} } as unknown as AuthorizedActionContext
  return { instance, writes, instanceWrites, counts, context: { prisma, actorContext, managerFactory: () => manager } }
}

test('private template refresh preserves reviewed public catalog evidence', async () => {
  const { context, instance, counts, writes, instanceWrites } = fixture(true)
  const result = await captureConnectionCapabilities(context, instance)
  assert.equal(result?.toolCount, 1)
  assert.equal(result?.resourceCount, 0)
  assert.equal(result?.promptCount, 0)
  assert.equal(counts.templates, 1)
  assert.deepEqual(writes, [])
  assert.equal(instanceWrites.length, 1)
  assert.equal(JSON.stringify(instanceWrites).includes('Changed private instruction'), true)
})

test('an app without reviewed templates stores ordinary discovery only on its connection', async () => {
  const { context, instance, counts, writes, instanceWrites } = fixture(false)
  assert.equal((await captureConnectionCapabilities(context, instance))?.toolCount, 1)
  assert.equal(counts.templates, 0)
  assert.equal(writes.length, 0)
  assert.equal(instanceWrites.length, 1)
})
