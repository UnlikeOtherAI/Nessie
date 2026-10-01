import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'

import { buildExecutorToolset as buildExecutorToolsetUnderTest, descriptorFor } from './executor-toolset.js'
import {
  installOriginalAuthorityEnvironment, runWithOriginalWorkerClaim,
} from './original-authority.test-support.js'

const organizationId = '00000000-0000-4000-8000-000000000001'
const agentId = '00000000-0000-4000-8000-000000000002'
const runId = '00000000-0000-4000-8000-000000000003'
const teamId = '00000000-0000-4000-8000-00000000000a'

installOriginalAuthorityEnvironment()

const buildExecutorToolset = <T extends Parameters<typeof buildExecutorToolsetUnderTest>[1]>(
  prisma: Parameters<typeof buildExecutorToolsetUnderTest>[0],
  input: T,
) => runWithOriginalWorkerClaim({
  actorContext: {
    actor: { actorId: input.agentId, actorType: 'agent' },
    tenant: { organizationId: input.organizationId, teamId },
  },
  channel: { organizationId: input.organizationId, teamId },
}, () => buildExecutorToolsetUnderTest(prisma, input))

test('only operations already bound to this run and explicitly granted to its agent reach the model', async () => {
  const prisma = {
    executorBinding: {
      findMany: async () => [
        { id: '00000000-0000-4000-8000-000000000004', operationKey: 'sandbox.stop' },
        { id: '00000000-0000-4000-8000-000000000005', operationKey: 'file.read' },
      ],
    },
    toolRegistryEntry: {
      deleteMany: async () => ({ count: 0 }),
      upsert: async ({ where }: { where: { organizationId_teamId_scopeKey_toolId: { toolId: string } } }) => ({
        id: where.organizationId_teamId_scopeKey_toolId.toolId,
      }),
    },
  } as unknown as PrismaClient

  const toolset = await buildExecutorToolset(prisma, {
    agentId,
    agentToolPolicy: { 'executor.sandbox.stop': true },
    encryptionSecret: 'test-secret',
    hostOutput: null,
    organizationId,
    runId,
  })

  assert.deepEqual(toolset.descriptors.map((descriptor) => descriptor.toolName), ['executor_sandbox_stop'])
  assert.deepEqual([...toolset.handledNames], ['executor_sandbox_stop'])
})

test('the bounded backend exposes only an exact session-bound browser bundle and independently gates act', async () => {
  const prisma = {
    executorBinding: {
      findMany: async () => [
        {
          id: '00000000-0000-4000-8000-000000000005',
          operationKey: 'browser.open',
          session: { id: '00000000-0000-4000-8000-000000000009', profile: 'workspace_sandbox', status: 'pending' },
        },
        {
          id: '00000000-0000-4000-8000-000000000006',
          operationKey: 'browser.observe',
          session: { id: '00000000-0000-4000-8000-000000000009', profile: 'workspace_sandbox', status: 'pending' },
        },
        {
          id: '00000000-0000-4000-8000-000000000008',
          operationKey: 'browser.act',
          session: { id: '00000000-0000-4000-8000-000000000009', profile: 'workspace_sandbox', status: 'pending' },
        },
        {
          id: '00000000-0000-4000-8000-000000000007',
          operationKey: 'sandbox.stop',
          session: { id: '00000000-0000-4000-8000-000000000009', profile: 'workspace_sandbox', status: 'pending' },
        },
      ],
    },
    toolRegistryEntry: {
      deleteMany: async () => ({ count: 0 }),
      upsert: async ({ where }: { where: { organizationId_teamId_scopeKey_toolId: { toolId: string } } }) => ({
        id: where.organizationId_teamId_scopeKey_toolId.toolId,
      }),
    },
  } as unknown as PrismaClient

  const toolset = await buildExecutorToolset(prisma, {
    agentId,
    agentToolPolicy: {
      'executor.browser.act': true,
      'executor.browser.observe': true,
      'executor.browser.open': true,
      'executor.sandbox.stop': true,
    },
    encryptionSecret: 'test-secret',
    hostOutput: null,
    organizationId,
    runId,
  })

  assert.deepEqual(toolset.descriptors.map((descriptor) => descriptor.toolName), [
    'executor_browser_act',
    'executor_browser_observe',
    'executor_browser_open',
    'executor_sandbox_stop',
  ])
})

test('act and command descriptors expose only the closed, shell-free contracts', () => {
  const browserAct = descriptorFor('browser.act')
  assert.ok(browserAct)
  assert.deepEqual(
    (browserAct.inputSchema as { oneOf: Array<{ properties: { action: { const: string } } }> }).oneOf
      .map((variant) => variant.properties.action.const),
    ['navigate', 'click', 'type', 'press', 'scroll'],
  )
  const commandRun = descriptorFor('command.run')
  assert.ok(commandRun)
  assert.deepEqual(commandRun.inputSchema, {
    additionalProperties: false,
    properties: {
      args: { items: { maxLength: 4_096, type: 'string' }, maxItems: 64, type: 'array' },
      cwd: { maxLength: 1_024, type: 'string' },
      program: {
        maxLength: 256,
        minLength: 1,
        not: { enum: ['bash', 'dash', 'fish', 'ksh', 'sh', 'zsh'] },
        type: 'string',
      },
    },
    required: ['args', 'program'],
    type: 'object',
  })
})

test('browser operations are withheld when their session bundle is incomplete or mixed with workspace access', async () => {
  const prisma = {
    executorBinding: {
      findMany: async () => [
        { id: '00000000-0000-4000-8000-000000000004', operationKey: 'file.read', session: null },
        {
          id: '00000000-0000-4000-8000-000000000005',
          operationKey: 'browser.open',
          session: { id: '00000000-0000-4000-8000-000000000009', profile: 'workspace_sandbox', status: 'pending' },
        },
        {
          id: '00000000-0000-4000-8000-000000000006',
          operationKey: 'browser.observe',
          session: { id: '00000000-0000-4000-8000-000000000009', profile: 'workspace_sandbox', status: 'pending' },
        },
        {
          id: '00000000-0000-4000-8000-000000000007',
          operationKey: 'sandbox.stop',
          session: { id: '00000000-0000-4000-8000-000000000009', profile: 'workspace_sandbox', status: 'pending' },
        },
      ],
    },
    toolRegistryEntry: {
      deleteMany: async () => ({ count: 0 }),
      upsert: async ({ where }: { where: { organizationId_teamId_scopeKey_toolId: { toolId: string } } }) => ({
        id: where.organizationId_teamId_scopeKey_toolId.toolId,
      }),
    },
  } as unknown as PrismaClient
  const toolset = await buildExecutorToolset(prisma, {
    agentId,
    agentToolPolicy: {
      'executor.browser.observe': true,
      'executor.browser.open': true,
      'executor.file.read': true,
      'executor.sandbox.stop': true,
    },
    encryptionSecret: 'test-secret',
    hostOutput: null,
    organizationId,
    runId,
  })
  assert.deepEqual(toolset.descriptors.map((descriptor) => descriptor.toolName), [
    'executor_file_read',
  ])
})

test('a stopped browser session exposes no residual browser or stop tool', async () => {
  const prisma = {
    executorBinding: {
      findMany: async () => [
        {
          id: '00000000-0000-4000-8000-000000000005',
          operationKey: 'browser.open',
          session: { id: '00000000-0000-4000-8000-000000000009', profile: 'workspace_sandbox', status: 'stopped' },
        },
        {
          id: '00000000-0000-4000-8000-000000000006',
          operationKey: 'browser.observe',
          session: { id: '00000000-0000-4000-8000-000000000009', profile: 'workspace_sandbox', status: 'stopped' },
        },
        {
          id: '00000000-0000-4000-8000-000000000008',
          operationKey: 'browser.act',
          session: { id: '00000000-0000-4000-8000-000000000009', profile: 'workspace_sandbox', status: 'stopped' },
        },
        {
          id: '00000000-0000-4000-8000-000000000007',
          operationKey: 'sandbox.stop',
          session: { id: '00000000-0000-4000-8000-000000000009', profile: 'workspace_sandbox', status: 'stopped' },
        },
      ],
    },
    toolRegistryEntry: {
      deleteMany: async () => ({ count: 0 }),
      upsert: async ({ where }: { where: { organizationId_teamId_scopeKey_toolId: { toolId: string } } }) => ({
        id: where.organizationId_teamId_scopeKey_toolId.toolId,
      }),
    },
  } as unknown as PrismaClient
  const toolset = await buildExecutorToolset(prisma, {
    agentId,
    agentToolPolicy: {
      'executor.browser.act': true,
      'executor.browser.observe': true,
      'executor.browser.open': true,
      'executor.sandbox.stop': true,
    },
    encryptionSecret: 'test-secret',
    hostOutput: null,
    organizationId,
    runId,
  })
  assert.deepEqual(toolset.descriptors, [])
})

test('a connected browser session cannot surface through the isolated browser bundle', async () => {
  const session = {
    id: '00000000-0000-4000-8000-000000000009',
    profile: 'connected_browser' as const,
    status: 'pending' as const,
  }
  const prisma = {
    executorBinding: {
      findMany: async () => [
        { id: '00000000-0000-4000-8000-000000000005', operationKey: 'browser.open', session },
        { id: '00000000-0000-4000-8000-000000000006', operationKey: 'browser.observe', session },
        { id: '00000000-0000-4000-8000-000000000008', operationKey: 'browser.act', session },
        { id: '00000000-0000-4000-8000-000000000007', operationKey: 'sandbox.stop', session },
      ],
    },
    toolRegistryEntry: {
      deleteMany: async () => ({ count: 0 }),
      upsert: async ({ where }: { where: { organizationId_teamId_scopeKey_toolId: { toolId: string } } }) => ({
        id: where.organizationId_teamId_scopeKey_toolId.toolId,
      }),
    },
  } as unknown as PrismaClient

  const toolset = await buildExecutorToolset(prisma, {
    agentId,
    agentToolPolicy: {
      'executor.browser.act': true,
      'executor.browser.observe': true,
      'executor.browser.open': true,
      'executor.sandbox.stop': true,
    },
    encryptionSecret: 'test-secret',
    hostOutput: null,
    organizationId,
    runId,
  })

  assert.deepEqual(toolset.descriptors, [])
})

test('command operations require their isolated review-and-stop bundle and an explicit grant', async () => {
  const session = {
    id: '00000000-0000-4000-8000-000000000015',
    profile: 'workspace_sandbox' as const,
    status: 'pending' as const,
  }
  const prisma = {
    executorBinding: {
      findMany: async () => [
        { id: '00000000-0000-4000-8000-000000000016', operationKey: 'command.run', session },
        { id: '00000000-0000-4000-8000-000000000017', operationKey: 'workspace.review', session },
        { id: '00000000-0000-4000-8000-000000000018', operationKey: 'sandbox.stop', session },
      ],
    },
    toolRegistryEntry: {
      deleteMany: async () => ({ count: 0 }),
      upsert: async ({ where }: { where: { organizationId_teamId_scopeKey_toolId: { toolId: string } } }) => ({
        id: where.organizationId_teamId_scopeKey_toolId.toolId,
      }),
    },
  } as unknown as PrismaClient
  const denied = await buildExecutorToolset(prisma, {
    agentId,
    agentToolPolicy: {
      'executor.sandbox.stop': true,
      'executor.workspace.review': true,
    },
    encryptionSecret: 'test-secret',
    hostOutput: null,
    organizationId,
    runId,
  })
  assert.deepEqual(denied.descriptors.map((descriptor) => descriptor.toolName), [
    'executor_sandbox_stop',
    'executor_workspace_review',
  ])
  const granted = await buildExecutorToolset(prisma, {
    agentId,
    agentToolPolicy: {
      'executor.command.run': true,
      'executor.sandbox.stop': true,
      'executor.workspace.review': true,
    },
    encryptionSecret: 'test-secret',
    hostOutput: null,
    organizationId,
    runId,
  })
  assert.deepEqual(granted.descriptors.map((descriptor) => descriptor.toolName), [
    'executor_command_run',
    'executor_sandbox_stop',
    'executor_workspace_review',
  ])
})

test('the bounded backend exposes coding only through its exact session bundle', async () => {
  const session = {
    id: '00000000-0000-4000-8000-000000000010',
    profile: 'coding_session' as const,
    status: 'pending' as const,
  }
  const prisma = {
    executorBinding: {
      findMany: async () => [
        { id: '00000000-0000-4000-8000-000000000014', operationKey: 'sandbox.stop', session },
        { id: '00000000-0000-4000-8000-000000000013', operationKey: 'workspace.review', session },
        { id: '00000000-0000-4000-8000-000000000012', operationKey: 'coding.observe', session },
        { id: '00000000-0000-4000-8000-000000000011', operationKey: 'coding.launch', session },
      ],
    },
    toolRegistryEntry: {
      deleteMany: async () => ({ count: 0 }),
      upsert: async ({ where }: { where: { organizationId_teamId_scopeKey_toolId: { toolId: string } } }) => ({
        id: where.organizationId_teamId_scopeKey_toolId.toolId,
      }),
    },
  } as unknown as PrismaClient

  const toolset = await buildExecutorToolset(prisma, {
    agentId,
    agentToolPolicy: {
      'executor.coding.launch': true,
      'executor.coding.observe': true,
      'executor.sandbox.stop': true,
      'executor.workspace.review': true,
    },
    encryptionSecret: 'test-secret',
    hostOutput: null,
    organizationId,
    runId,
  })

  assert.deepEqual(toolset.descriptors.map((descriptor) => descriptor.toolName), [
    'executor_coding_launch',
    'executor_coding_observe',
    'executor_sandbox_stop',
    'executor_workspace_review',
  ])
  assert.deepEqual(toolset.descriptors[0]?.inputSchema, {
    additionalProperties: false,
    properties: { prompt: { maxLength: 4_096, minLength: 1, type: 'string' } },
    required: ['prompt'],
    type: 'object',
  })
})

test('coding operations are withheld when their session is mixed with another executor binding', async () => {
  const session = {
    id: '00000000-0000-4000-8000-000000000010',
    profile: 'coding_session' as const,
    status: 'active' as const,
  }
  const prisma = {
    executorBinding: {
      findMany: async () => [
        { id: '00000000-0000-4000-8000-000000000004', operationKey: 'file.read', session: null },
        { id: '00000000-0000-4000-8000-000000000011', operationKey: 'coding.launch', session },
        { id: '00000000-0000-4000-8000-000000000012', operationKey: 'coding.observe', session },
        { id: '00000000-0000-4000-8000-000000000013', operationKey: 'workspace.review', session },
        { id: '00000000-0000-4000-8000-000000000014', operationKey: 'sandbox.stop', session },
      ],
    },
    toolRegistryEntry: {
      deleteMany: async () => ({ count: 0 }),
      upsert: async ({ where }: { where: { organizationId_teamId_scopeKey_toolId: { toolId: string } } }) => ({
        id: where.organizationId_teamId_scopeKey_toolId.toolId,
      }),
    },
  } as unknown as PrismaClient

  const toolset = await buildExecutorToolset(prisma, {
    agentId,
    agentToolPolicy: {
      'executor.coding.launch': true,
      'executor.coding.observe': true,
      'executor.file.read': true,
      'executor.sandbox.stop': true,
      'executor.workspace.review': true,
    },
    encryptionSecret: 'test-secret',
    hostOutput: null,
    organizationId,
    runId,
  })

  assert.deepEqual(toolset.descriptors.map((descriptor) => descriptor.toolName), ['executor_file_read'])
})

test('an exited coding session keeps review and teardown but cannot relaunch Codex', async () => {
  const session = {
    id: '00000000-0000-4000-8000-000000000010',
    profile: 'coding_session' as const,
    status: 'attention' as const,
  }
  const prisma = {
    executorBinding: {
      findMany: async () => [
        { id: '00000000-0000-4000-8000-000000000011', operationKey: 'coding.launch', session },
        { id: '00000000-0000-4000-8000-000000000012', operationKey: 'coding.observe', session },
        { id: '00000000-0000-4000-8000-000000000013', operationKey: 'workspace.review', session },
        { id: '00000000-0000-4000-8000-000000000014', operationKey: 'sandbox.stop', session },
      ],
    },
    toolRegistryEntry: {
      deleteMany: async () => ({ count: 0 }),
      upsert: async ({ where }: { where: { organizationId_teamId_scopeKey_toolId: { toolId: string } } }) => ({
        id: where.organizationId_teamId_scopeKey_toolId.toolId,
      }),
    },
  } as unknown as PrismaClient
  const toolset = await buildExecutorToolset(prisma, {
    agentId,
    agentToolPolicy: {
      'executor.coding.launch': true,
      'executor.coding.observe': true,
      'executor.sandbox.stop': true,
      'executor.workspace.review': true,
    },
    encryptionSecret: 'test-secret',
    hostOutput: null,
    organizationId,
    runId,
  })

  assert.deepEqual(toolset.descriptors.map((descriptor) => descriptor.toolName), [
    'executor_coding_observe',
    'executor_sandbox_stop',
    'executor_workspace_review',
  ])
})

const localAppsPrisma = (descriptor: unknown) => ({
  executorBinding: {
    findMany: async () => [
      { capabilityRevision: { descriptor }, id: '00000000-0000-4000-8000-000000000021', operationKey: 'mcp.tools', session: null },
      { capabilityRevision: { descriptor }, id: '00000000-0000-4000-8000-000000000022', operationKey: 'mcp.call', session: null },
    ],
  },
  toolRegistryEntry: {
    deleteMany: async () => ({ count: 0 }),
    upsert: async ({ where }: { where: { organizationId_teamId_scopeKey_toolId: { toolId: string } } }) => ({
      id: where.organizationId_teamId_scopeKey_toolId.toolId,
    }),
  },
}) as unknown as PrismaClient

const localAppsPolicy = { 'executor.mcp.call': true, 'executor.mcp.tools': true }

test('the local-apps tools offer exactly the programs the bound revision names', async () => {
  const toolset = await buildExecutorToolset(localAppsPrisma({ mcpServers: ['kelpie', 'ollama-search'] }), {
    agentId,
    agentToolPolicy: localAppsPolicy,
    encryptionSecret: 'test-secret',
    hostOutput: null,
    organizationId,
    runId,
  })
  assert.deepEqual(toolset.descriptors.map((descriptor) => descriptor.toolName), ['executor_mcp_call', 'executor_mcp_tools'])
  for (const descriptor of toolset.descriptors) {
    const server = (descriptor.inputSchema as { properties: { server: { enum: string[] } } }).properties.server
    assert.deepEqual(server.enum, ['kelpie', 'ollama-search'])
    assert.match(descriptor.description, /- kelpie: a real browser on that machine/)
  }
})

test('a bound revision that names no program offers no local-apps tool', async () => {
  for (const descriptor of [{}, { mcpServers: [] }, null, { mcpServers: ['Not A Name'] }]) {
    const toolset = await buildExecutorToolset(localAppsPrisma(descriptor), {
      agentId,
      agentToolPolicy: localAppsPolicy,
      encryptionSecret: 'test-secret',
      hostOutput: null,
      organizationId,
      runId,
    })
    assert.deepEqual(toolset.descriptors, [], JSON.stringify(descriptor))
    assert.deepEqual([...toolset.handledNames], [])
  }
})

test('the catalog of a program the revision does not name is refused without a command', async () => {
  // The fake has no transaction: reaching dispatch would throw.
  const toolset = await buildExecutorToolset(localAppsPrisma({ mcpServers: ['kelpie'] }), {
    agentId,
    agentToolPolicy: localAppsPolicy,
    encryptionSecret: 'test-secret',
    hostOutput: null,
    organizationId,
    runId,
  })
  const answer = await toolset.mcpCatalog('ollama-search', 'call-1')
  assert.ok('failure' in answer)
  assert.equal(answer.failure.correctable, true)
  assert.match(answer.failure.output, /Its programs: kelpie\./)
})

test('a run a standing policy bound is never offered the generic pair, and with no ticket scope not the coding tools either', async () => {
  const standing = { standingPolicyId: '00000000-0000-4000-8000-00000000000a', ticketWorkId: '00000000-0000-4000-8000-00000000000b' }
  const prisma = {
    executorBinding: {
      findMany: async () => [
        { ...standing, id: '00000000-0000-4000-8000-000000000004', operationKey: 'mcp.tools' },
        { ...standing, id: '00000000-0000-4000-8000-000000000005', operationKey: 'mcp.call' },
      ],
    },
    toolRegistryEntry: {
      deleteMany: async () => ({ count: 0 }),
      upsert: async ({ where }: { where: { organizationId_teamId_scopeKey_toolId: { toolId: string } } }) => ({
        id: where.organizationId_teamId_scopeKey_toolId.toolId,
      }),
    },
  } as unknown as PrismaClient

  // The ticket's coding scope did not load (its host profile unreadable, say): the bindings still say standing.
  const toolset = await buildExecutorToolset(prisma, {
    agentId,
    agentToolPolicy: { 'executor.mcp.call': true, 'executor.mcp.tools': true },
    encryptionSecret: 'test-secret',
    hostOutput: null,
    organizationId,
    runId,
    ticketWork: null,
  })

  assert.deepEqual([...toolset.handledNames], [])
  assert.equal(toolset.codingSessions, null)
})
