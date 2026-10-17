import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { assertExecutorCommandBindingCurrent } from '../src/index.js'

const bindingId = '00000000-0000-4000-8000-000000000002'
const executorId = '00000000-0000-4000-8000-000000000003'
const organizationId = '00000000-0000-4000-8000-000000000006'
const capabilityRevisionId = '00000000-0000-4000-8000-000000000007'
const currentBindingPrisma = (
  agentAssigned: boolean,
  operationKey: 'browser.open' | 'coding.launch' | 'sandbox.stop' | 'workspace.review' = 'sandbox.stop',
  sessionStatus: 'active' | 'pending' | 'stopped' = 'active',
): PrismaClient => {
  const sessionId = operationKey === 'browser.open' || operationKey === 'coding.launch'
    ? '00000000-0000-4000-8000-000000000009'
    : null
  const candidate = {
    actorUserId: '00000000-0000-4000-8000-000000000006',
    agentId: '00000000-0000-4000-8000-000000000007',
    authorizationRevision: 3,
    executorId,
    runId: null,
  }
  const client = {
    $executeRaw: async () => 1,
    agent: {
      findFirst: async () => ({ toolPolicy: { [`executor.${operationKey}`]: true } }),
    },
    executor: {
      updateMany: async () => ({ count: 0 }),
      findUnique: async () => ({
        authorizationRevision: 3,
        capabilityRevisions: [{ id: capabilityRevisionId }],
        id: executorId,
        operationGrants: [{ state: 'allowed' }],
        organizationId: organizationId,
        privateAssignments: [
          { agentId: null, principalKind: 'user', role: 'admin', userId: candidate.actorUserId },
          ...(agentAssigned
            ? [{ agentId: candidate.agentId, principalKind: 'agent', role: 'use', userId: null }]
            : []),
        ],
        projectId: null,
        scopeKind: 'private',
        status: 'online',
        lastSeenAt: new Date(),
      }),
    },
    executorAvailabilityCandidate: { findUnique: async () => candidate },
    executorBinding: {
      findUnique: async () => ({
        authorizationRevision: 3,
        candidateHandleDigest: 'sha256:binding-provenance',
        capabilityRevisionId,
        executorId,
        operationKey,
        runId: '00000000-0000-4000-8000-000000000008',
        sessionId,
        session: sessionId
          ? {
            executorId,
            profile: operationKey === 'coding.launch' ? 'coding_session' : 'workspace_sandbox',
            runId: '00000000-0000-4000-8000-000000000008',
            status: sessionStatus,
            }
          : null,
      }),
    },
    executorCapabilityRevision: {
      findUnique: async () => ({ descriptor: {
        limits: { maxCommandRuntimeSeconds: 30, maxResultBytes: 65_536, maxSessions: 1 },
        localPolicyDigest: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        operationKeys: [operationKey],
        platform: { architecture: 'arm64', os: 'macos', osMajorVersion: 15 },
        sandboxBackend: 'virtualization_framework',
        supervisor: 'desktop',
        profiles: operationKey === 'coding.launch'
          ? ['workspace_sandbox', 'coding_session']
          : ['workspace_sandbox'],
        protocolVersion: 1,
        revision: 1,
      }, reviewStatus: 'active' }),
    },
    executorTeamAccess: { findUnique: async () => null },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: {
      findFirst: async () => ({ id: 'local-membership' }),
      findUnique: async () => ({ deactivatedAt: null }),
    },
    team: { findFirst: async () => ({
      id: 'local-team', externalOrgId: null, externalTeamId: null,
      project: { organization: { externalOrgId: null } },
    }) },
    teamMember: { findUnique: async () => ({ userId: candidate.actorUserId }) },
    run: {
      findUnique: async () => ({
        agentId: candidate.agentId,
        thread: { channel: { organizationId, projectId: null, teamId: 'local-team' } },
        triggerMessage: { userId: candidate.actorUserId },
      }),
    },
    toolRegistryEntry: {
      deleteMany: async () => ({ count: 0 }),
      upsert: async ({ where }: { where: { organizationId_scopeKey_toolId: { toolId: string } } }) => ({
        id: where.organizationId_scopeKey_toolId.toolId,
      }),
    },
  }
  return client as unknown as PrismaClient
}

test('dispatch rechecks the private user and agent assignments held by a binding', async () => {
  await assert.doesNotReject(
    assertExecutorCommandBindingCurrent(
      currentBindingPrisma(true) as never,
      bindingId,
      { authorizationRead: null },
    ),
  )
  await assert.rejects(
    assertExecutorCommandBindingCurrent(
      currentBindingPrisma(false) as never,
      bindingId,
      { authorizationRead: null },
    ),
    { code: 'EXECUTOR_BINDING_FENCED' },
  )
})

test('an ordinary workspace review does not require a coding session', async () => {
  await assert.doesNotReject(
    assertExecutorCommandBindingCurrent(
      currentBindingPrisma(true, 'workspace.review') as never,
      bindingId,
      { authorizationRead: null },
    ),
  )
})

test('delivery fences a browser command after its session is stopped', async () => {
  const client = currentBindingPrisma(true, 'browser.open') as unknown as {
    executorBinding: { findUnique: () => Promise<Record<string, unknown>> }
  }
  const original = client.executorBinding.findUnique
  let reads = 0
  client.executorBinding.findUnique = async () => ({
    ...(await original()),
    session: {
      executorId,
      profile: 'workspace_sandbox',
      runId: '00000000-0000-4000-8000-000000000008',
      status: ++reads === 1 ? 'active' : 'stopped',
    },
  })
  await assert.rejects(
    assertExecutorCommandBindingCurrent(client as unknown as never, bindingId, { authorizationRead: null }),
    { code: 'EXECUTOR_BINDING_FENCED' },
  )
  assert.equal(reads, 2)
})

test('only browser.open can consume its own pending browser session', async () => {
  const client = currentBindingPrisma(true, 'browser.open', 'pending') as never
  await assert.rejects(
    assertExecutorCommandBindingCurrent(client, bindingId, { authorizationRead: null }),
    { code: 'EXECUTOR_BINDING_FENCED' },
  )
  await assert.doesNotReject(
    assertExecutorCommandBindingCurrent(client, bindingId, { authorizationRead: null }, {
      allowPendingBrowserOpen: true,
    }),
  )
})

test('only coding.launch can consume its own pending coding session', async () => {
  const client = currentBindingPrisma(true, 'coding.launch', 'pending') as never
  await assert.rejects(
    assertExecutorCommandBindingCurrent(client, bindingId, { authorizationRead: null }),
    { code: 'EXECUTOR_BINDING_FENCED' },
  )
  await assert.doesNotReject(
    assertExecutorCommandBindingCurrent(client, bindingId, { authorizationRead: null }, {
      allowPendingCodingLaunch: true,
    }),
  )
})
