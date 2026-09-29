import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { McpToolDescriptor } from '@nessie/mcp-client'

import { projectMcpToolDescriptors } from '../src/index.js'
import { mcpToolDescriptorAnnotationsFromMetadata } from '../src/mcp-tool-registry-projection.js'
import {
  fingerprintMcpToolDescriptor,
  MCP_TOOL_DESCRIPTOR_FINGERPRINT_KEY,
} from '../src/mcp-tool-grant-fingerprint.js'

type UpsertCall = { create: Record<string, unknown> & { status: string }; update: Record<string, unknown> }

/** The row Postgres hands back: an output schema the create left out reads back as `null`. */
type StoredRow = {
  id: string
  description: string
  inputSchema: unknown
  metadata: unknown
  outputSchema: unknown
}

const makeTx = (existing: Array<{
  id: string
  toolId: string
  label: string
  description: string
  inputSchema: unknown
  outputSchema: unknown
}> = [], input: {
  personalAssistantId?: string
  existingDirectGrant?: { id: string }
} = {}) => {
  const upserts: UpsertCall[] = []
  const updateManys: Array<Record<string, unknown>> = []
  const createdGrants: Array<Record<string, unknown>> = []
  const tx = {
    $executeRaw: async () => 0,
    agent: {
      findFirst: async () => input.personalAssistantId
        ? { id: input.personalAssistantId }
        : null,
    },
    toolRegistryEntry: {
      findMany: async () => existing,
      upsert: async (args: UpsertCall): Promise<StoredRow> => {
        upserts.push(args)
        return {
          id: 'projected-entry',
          description: args.create.description as string,
          inputSchema: args.create.inputSchema,
          metadata: args.create.metadata,
          outputSchema: args.create.outputSchema ?? null,
        }
      },
      updateMany: async (args: Record<string, unknown>) => {
        updateManys.push(args)
        return { count: 0 }
      },
    },
    toolGrant: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        createdGrants.push(data)
        return data
      },
      findFirst: async () => input.existingDirectGrant ?? null,
    },
  } as unknown as Pick<PrismaClient, '$executeRaw' | 'agent' | 'toolGrant' | 'toolRegistryEntry'>
  return { tx, upserts, updateManys, createdGrants }
}

const descriptor: McpToolDescriptor = {
  name: 'search',
  description: 'Search things',
  inputSchema: { type: 'object' },
}

test('user-scope instances project tools as active (self-service, no review gate)', async () => {
  const { tx, upserts } = makeTx()
  await projectMcpToolDescriptors(tx, {
    organizationId: 'org1',
    instance: { id: 'inst1', scopeType: 'user', scopeId: 'user1' },
    descriptors: [descriptor],
  })
  assert.equal(upserts.length, 1)
  assert.equal(upserts[0]?.create.status, 'active')
})

test('shared-scope instances keep the pending_review governance gate', async () => {
  for (const scopeType of ['organization', 'team', 'channel'] as const) {
    const { tx, upserts } = makeTx()
    await projectMcpToolDescriptors(tx, {
      organizationId: 'org1',
      instance: { id: 'inst1', scopeType, scopeId: 'scope1' },
      descriptors: [descriptor],
    })
    assert.equal(upserts[0]?.create.status, 'pending_review', scopeType)
  }
})

test('drift on a user-scope instance re-activates instead of demanding review', async () => {
  const { tx, upserts } = makeTx([
    {
      id: 'entry1',
      toolId: 'mcp:inst1:search',
      label: 'old label',
      description: 'old',
      inputSchema: {},
      outputSchema: null,
    },
  ])
  await projectMcpToolDescriptors(tx, {
    organizationId: 'org1',
    instance: { id: 'inst1', scopeType: 'user', scopeId: 'user1' },
    descriptors: [descriptor],
  })
  assert.equal(upserts[0]?.update.status, 'active')
})

test('a newly projected protected tool seeds a descriptor-bound PA default grant', async () => {
  const { tx, createdGrants, upserts } = makeTx([], {
    personalAssistantId: 'personal-assistant',
  })

  await projectMcpToolDescriptors(tx, {
    organizationId: 'org1',
    instance: {
      id: 'inst1',
      requiresExplicitToolGrant: true,
      scopeType: 'user',
      scopeId: 'user1',
    },
    descriptors: [descriptor],
  })

  // The worker's dispatch check fingerprints the persisted row
  // (worker/src/run/mcp-toolset.ts descriptorFingerprint); the default grant
  // must carry exactly that digest or the PA never holds the tool.
  const stored = {
    description: descriptor.description,
    inputSchema: descriptor.inputSchema,
    metadata: upserts[0]?.create.metadata,
    outputSchema: null,
  }
  assert.deepEqual(createdGrants, [{
    agentId: 'personal-assistant',
    config: {
      [MCP_TOOL_DESCRIPTOR_FINGERPRINT_KEY]: fingerprintMcpToolDescriptor({
        annotations: mcpToolDescriptorAnnotationsFromMetadata(stored.metadata),
        description: stored.description ?? '',
        inputSchema: stored.inputSchema,
        name: descriptor.name,
        outputSchema: stored.outputSchema,
      }),
    },
    roleId: null,
    source: 'agent_override',
    state: 'allowed',
    toolId: 'projected-entry',
  }])
})

test('a direct PA revoke remains in force when a protected descriptor is projected', async () => {
  const { tx, createdGrants } = makeTx([], {
    existingDirectGrant: { id: 'denied-direct-grant' },
    personalAssistantId: 'personal-assistant',
  })

  await projectMcpToolDescriptors(tx, {
    organizationId: 'org1',
    instance: {
      id: 'inst1',
      requiresExplicitToolGrant: true,
      scopeType: 'user',
      scopeId: 'user1',
    },
    descriptors: [descriptor],
  })

  assert.deepEqual(createdGrants, [])
})
