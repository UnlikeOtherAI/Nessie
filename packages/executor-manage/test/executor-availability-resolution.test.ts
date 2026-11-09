import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'

import { resolveExecutorAvailabilityCandidates } from '../src/index.js'

const organizationId = '00000000-0000-4000-8000-000000000001'
const teamId = '00000000-0000-4000-8000-000000000006'
const actorUserId = '00000000-0000-4000-8000-000000000002'
const agentId = '00000000-0000-4000-8000-000000000003'

const actorContext = {
  actionContext: {},
  actor: { actorId: actorUserId, actorType: 'user' as const },
  tenant: { organizationId, teamId },
} as never

const descriptor = {
  limits: { maxCommandRuntimeSeconds: 30, maxResultBytes: 65_536, maxSessions: 1 },
  localPolicyDigest: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  operationKeys: ['sandbox.stop'],
  platform: { architecture: 'arm64', os: 'macos', osMajorVersion: 15 },
  sandboxBackend: 'virtualization_framework',
  supervisor: 'desktop',
  profiles: ['workspace_sandbox'],
  protocolVersion: 1,
  revision: 1,
}

const availableExecutor = (agentAssigned = true) => ({
  authorizationRevision: 7,
  capabilityRevisions: [{ id: '00000000-0000-4000-8000-000000000004', descriptor, reviewStatus: 'active' }],
  id: '00000000-0000-4000-8000-000000000005',
  operationGrants: [{ operationKey: 'sandbox.stop', state: 'allowed' }],
  privateAssignments: [
    { agentId: null, principalKind: 'user', role: 'admin', userId: actorUserId },
    ...(agentAssigned ? [{ agentId, principalKind: 'agent', role: 'use', userId: null }] : []),
  ],
  projectId: null,
  scopeKind: 'private',
  status: 'online',
  ownerPausedAt: null,
  lastSeenAt: new Date('2026-08-12T11:59:30.000Z'),
})

const availabilityPrisma = (
  executor: ReturnType<typeof availableExecutor>,
  created: Array<Record<string, unknown>>,
): PrismaClient => ({
  team: { findFirst: async () => ({ externalTeamId: null }) },
  agent: {
    findFirst: async () => ({
      id: agentId,
      toolPolicy: { 'executor.sandbox.stop': true },
    }),
  },
  executor: {
    findMany: async () => [executor],
    updateMany: async ({ data, where }: {
      data: { status: 'offline'; statusDetail: string }
      where: { OR: [{ lastSeenAt: null }, { lastSeenAt: { lt: Date } }]; status: 'online' }
    }) => {
      if (
        executor.status === where.status
        && (!executor.lastSeenAt || executor.lastSeenAt < where.OR[1].lastSeenAt.lt)
      ) {
        Object.assign(executor, data)
        return { count: 1 }
      }
      return { count: 0 }
    },
  },
  executorAvailabilityCandidate: {
    create: async ({ data }: { data: Record<string, unknown> }) => {
      created.push(data)
      return data
    },
    deleteMany: async () => ({ count: 0 }),
  },
  executorTeamAccess: { findUnique: async () => null },
  // This fixture is an explicitly unbound installation with a local principal.
  organization: { findUnique: async () => ({ externalOrgId: null }) },
  user: { findUnique: async () => ({ uoaSub: null }) },
  organizationMember: { findUnique: async () => ({ deactivatedAt: null, role: 'member' }) },
  toolRegistryEntry: {
    deleteMany: async () => ({ count: 0 }),
    upsert: async ({ where }: { where: { organizationId_scopeKey_toolId: { toolId: string } } }) => ({
      id: where.organizationId_scopeKey_toolId.toolId,
    }),
  },
} as unknown as PrismaClient)

test('availability returns an opaque candidate only after every private gate agrees', async () => {
  const persisted: Array<Record<string, unknown>> = []
  const response = await resolveExecutorAvailabilityCandidates(
    availabilityPrisma(availableExecutor(), persisted),
    actorContext,
    { agentId, operationKeys: ['sandbox.stop'] },
    new Date('2026-08-12T12:00:00.000Z'),
  )

  assert.equal(response.explanations.length, 0)
  assert.equal(response.candidates.length, 1)
  assert.deepEqual(response.candidates[0]?.operationKeys, ['sandbox.stop'])
  assert.equal('executorId' in response.candidates[0]!, false)
  assert.match(response.candidates[0]!.handle, /^[A-Za-z0-9_-]{43}$/)
  assert.equal(persisted[0]?.executorId, availableExecutor().id)
  assert.equal(persisted[0]?.handleDigest?.toString().startsWith('sha256:'), true)
})

test('private availability fails closed when the exact agent assignment is absent', async () => {
  const response = await resolveExecutorAvailabilityCandidates(
    availabilityPrisma(availableExecutor(false), []),
    actorContext,
    { agentId, operationKeys: ['sandbox.stop'] },
    new Date('2026-08-12T12:00:00.000Z'),
  )

  assert.deepEqual(response.candidates, [])
  assert.deepEqual(response.explanations, [{ readiness: 'unavailable', reason: 'scope_mismatch' }])
})

test('a local-apps candidate names no program, no executor label and no executor id', async () => {
  // The launcher's "Local apps on this machine" leans on this: the reviewed
  // revision names its programs, and none of that may reach the browser.
  const mcpServers = ['kelpie', 'coding-sessions']
  const executor = {
    ...availableExecutor(),
    capabilityRevisions: [{
      descriptor: { ...descriptor, mcpServers, operationKeys: ['mcp.tools', 'mcp.call'] },
      id: '00000000-0000-4000-8000-000000000004',
      reviewStatus: 'active',
    }],
    label: 'OndrejÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢s workstation',
    operationGrants: [
      { operationKey: 'mcp.tools', state: 'allowed' },
      { operationKey: 'mcp.call', state: 'allowed' },
    ],
  }
  const prisma = availabilityPrisma(executor, [])
  const agents = prisma.agent as unknown as { findFirst: () => Promise<unknown> }
  agents.findFirst = async () => ({
    id: agentId,
    toolPolicy: { 'executor.mcp.call': true, 'executor.mcp.tools': true },
  })
  const assertOpaque = (response: unknown): void => {
    const serialized = JSON.stringify(response)
    for (const secret of [...mcpServers, executor.label, executor.id, executor.capabilityRevisions[0]!.id]) {
      assert.equal(serialized.includes(secret), false, `the answer carries ${secret}`)
    }
  }

  const offered = await resolveExecutorAvailabilityCandidates(
    prisma,
    actorContext,
    { agentId, operationKeys: ['mcp.tools', 'mcp.call'] },
    new Date('2026-08-12T12:00:00.000Z'),
  )
  assert.equal(offered.candidates.length, 1, JSON.stringify(offered.explanations))
  assert.deepEqual(offered.candidates[0]?.operationKeys, ['mcp.tools', 'mcp.call'])
  assertOpaque(offered)

  // The explanation for a machine that cannot offer the pair is as opaque.
  executor.status = 'offline'
  const refused = await resolveExecutorAvailabilityCandidates(
    prisma,
    actorContext,
    { agentId, operationKeys: ['mcp.tools', 'mcp.call'] },
    new Date('2026-08-12T12:00:00.000Z'),
  )
  assert.deepEqual(refused.candidates, [])
  assert.ok(refused.explanations.length > 0)
  assertOpaque(refused)
})

test('an expired heartbeat is durably offline before availability is resolved', async () => {
  const executor = availableExecutor()
  executor.lastSeenAt = new Date('2026-08-12T11:58:59.999Z')
  const response = await resolveExecutorAvailabilityCandidates(
    availabilityPrisma(executor, []),
    actorContext,
    { agentId, operationKeys: ['sandbox.stop'] },
    new Date('2026-08-12T12:00:00.000Z'),
  )

  assert.equal(executor.status, 'offline')
  assert.deepEqual(response.candidates, [])
  assert.deepEqual(response.explanations, [{
    readiness: 'unavailable',
    reason: 'executor_offline',
  }])
})

test('availability refuses absent or withdrawn local authority before publishing a candidate', async () => {
  for (const state of ['missing-principal', 'withdrawn-member', 'bound-without-proof'] as const) {
    const persisted: Array<Record<string, unknown>> = []
    const prisma = availabilityPrisma(availableExecutor(), persisted)
    if (state === 'missing-principal') Object.assign(prisma.user, { findUnique: async () => null })
    if (state === 'withdrawn-member') Object.assign(prisma.organizationMember, { findUnique: async () => null })
    if (state === 'bound-without-proof') Object.assign(prisma.organization, { findUnique: async () => ({
      externalOrgId: 'uoa-org',
    }) })
    await assert.rejects(resolveExecutorAvailabilityCandidates(prisma, actorContext,
      { agentId, operationKeys: ['sandbox.stop'] }), { code: 'SCOPE_ENTITLEMENT_DENIED' })
    assert.equal(persisted.length, 0)
  }
})
