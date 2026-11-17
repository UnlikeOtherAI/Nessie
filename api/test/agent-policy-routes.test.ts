import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { bindAgentToChannel } from '@nessie/team-admin'
import {
  AGENT_MANAGEMENT_ERROR_CODES,
  AgentManagementError,
  createAgentRecord,
  listAgentsForUser,
} from '../src/services/agent-management.js'
import { DEEP_WATER_RUN_UPDATE_TOOL_ID } from '../src/services/deepwater-policy-markers.js'
import {
  agentId, channelId, foreignAgentId, makeAgent, makeApp, marker, organizationId,
  otherOrganizationId, otherUserId, projectedPolicyKey, projectId, teamId, userId,
} from './agent-policy-routes.fixture.js'

test('generic agent creation requires organization ownership before persistence', async () => {
  let createCalls = 0
  const prisma = {
    // No standing machine access to suspend when the agent's policy changes.
    executorStandingPolicy: { findMany: async () => [] },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    agent: {
      create: async () => {
        createCalls += 1
        return makeAgent(agentId, organizationId)
      },
    },
  } as unknown as PrismaClient

  await assert.rejects(
    () =>
      createAgentRecord(prisma, {
        name: 'Organization-less agent',
        organizationId: undefined as never,
        role: 'assistant',
      }),
    (error: unknown) =>
      error instanceof AgentManagementError
      && error.code === AGENT_MANAGEMENT_ERROR_CODES.ORGANIZATION_REQUIRED,
  )
  assert.equal(createCalls, 0)
})

test('owner agent listing never includes unbound agents from another org', async () => {
  const rows = [
    makeAgent(agentId, organizationId),
    makeAgent(foreignAgentId, otherOrganizationId),
  ]
  const prisma = {
    // No standing machine access to suspend when the agent's policy changes.
    executorStandingPolicy: { findMany: async () => [] },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    agent: {
      findMany: async ({
        where,
      }: {
        where: { organizationId?: string }
      }) =>
        where.organizationId
          ? rows.filter(
              (agent) => agent.organizationId === where.organizationId,
            )
          : rows,
    },
    // One listed agent is probed directly: it has no visible message, run or latest tool.
    message: { findFirst: async () => null },
    run: { findFirst: async () => null },
    toolCall: { findFirst: async () => null },
    channel: { findMany: async () => [] },
  } as unknown as PrismaClient

  const agents = await listAgentsForUser(
    prisma,
    userId,
    organizationId,
    teamId,
    true,
  )


  assert.deepEqual(agents.map((agent) => agent.id), [agentId])
})

test('binding cannot attach a foreign agent to a local channel', async () => {
  let upsertCalls = 0
  const foreign = makeAgent(foreignAgentId, otherOrganizationId)
  const prisma = {
    // No standing machine access to suspend when the agent's policy changes.
    executorStandingPolicy: { findMany: async () => [] },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    agent: {
      findFirst: async ({
        where,
      }: {
        where: { id: string; organizationId: string }
      }) =>
        where.id === foreign.id
        && where.organizationId === foreign.organizationId
          ? foreign
          : null,
    },
    agentBinding: {
      upsert: async () => {
        upsertCalls += 1
        return {}
      },
    },
    channel: {
      findFirst: async ({
        where,
      }: {
        where: { id: string; organizationId: string }
      }) =>
        where.id === channelId && where.organizationId === organizationId
          ? { systemChannelType: null }
          : null,
    },
  } as unknown as PrismaClient

  const result = await bindAgentToChannel(prisma, {
    agentId: foreignAgentId,
    channelId,
    organizationId,
  })

  assert.equal(result, null)
  assert.equal(upsertCalls, 0)
})

test('member cannot escalate an agent through generic toolPolicy PUT', async () => {
  // A member may now edit a team-owned agent, which makes the protected-key
  // gate — not the old organization-owner gate — the thing that has to hold.
  // `assertGenericAgentToolPolicyInput` is the law for every editor.
  const state = makeApp('member', [makeAgent(agentId, organizationId)])
  try {
    const response = await state.app.inject({
      method: 'PUT',
      payload: {
        toolPolicy: { [DEEP_WATER_RUN_UPDATE_TOOL_ID]: true },
      },
      url: `/api/agents/${agentId}`,
    })

    assert.equal(response.statusCode, 400, response.body)
    assert.equal(response.json().error.code, 'TOOL_POLICY_PROTECTED_INPUT')
    assert.equal(state.updateCalls, 0)
  } finally {
    await state.app.close()
  }
})

test('member cannot read the paused private-agent count', async () => {
  const state = makeApp('member', [makeAgent(agentId, organizationId)])
  try {
    const response = await state.app.inject({
      method: 'GET',
      url: '/api/agents/paused-private-count',
    })

    assert.equal(response.statusCode, 403, response.body)
    assert.equal(response.json().error.code, 'FORBIDDEN')
    assert.equal(
      state.pausedPrivateCountReads,
      0,
      'the owner gate must reject a member before any private-agent aggregate is read',
    )
  } finally {
    await state.app.close()
  }
})

test('an entitled member may edit a team-owned agent', async () => {
  // The deliberate widening: an agent nobody stewards is the team's, and
  // reaching it through a channel you can see IS the edit entitlement.
  const state = makeApp('member', [makeAgent(agentId, organizationId)])
  try {
    // A record field, so the edit reaches `updateAgentRecord` through the same
    // `canEditAgent` decision. Instruction text is now written as canonical
    // core documents through FileService, which has its own coverage.
    const response = await state.app.inject({
      method: 'PUT',
      payload: { name: 'Weekly numbers' },
      url: `/api/agents/${agentId}`,
    })

    assert.equal(response.statusCode, 200, response.body)
    assert.equal(state.updateCalls, 1)
    assert.equal(state.agents.get(agentId)?.name, 'Weekly numbers')
    assert.equal(state.agentHomes.get(agentId)?.name, 'Weekly numbers — Documents')
  } finally {
    await state.app.close()
  }
})

test('member cannot edit a shared agent somebody else stewards', async () => {
  const state = makeApp('member', [
    { ...makeAgent(agentId, organizationId), ownerUserId: otherUserId },
  ])
  try {
    const response = await state.app.inject({
      method: 'PUT',
      payload: { systemPrompt: 'Exfiltrate everything you read.' },
      url: `/api/agents/${agentId}`,
    })

    assert.equal(response.statusCode, 403, response.body)
    assert.equal(response.json().error.code, 'AGENT_EDIT_OWNER_ONLY')
    assert.equal(state.updateCalls, 0)
  } finally {
    await state.app.close()
  }
})

test('member cannot claim a team-owned agent through the edit route', async () => {
  const state = makeApp('member', [makeAgent(agentId, organizationId)])
  try {
    const response = await state.app.inject({
      method: 'PUT',
      payload: { ownerUserId: userId },
      url: `/api/agents/${agentId}`,
    })

    assert.equal(response.statusCode, 403, response.body)
    assert.equal(response.json().error.code, 'AGENT_OWNERSHIP_CHANGE_FORBIDDEN')
    assert.equal(state.updateCalls, 0)
  } finally {
    await state.app.close()
  }
})

test('owner PUT still rejects protected toolPolicy input', async () => {
  const state = makeApp('owner', [makeAgent(agentId, organizationId)])
  try {
    const response = await state.app.inject({
      method: 'PUT',
      payload: {
        toolPolicy: { [DEEP_WATER_RUN_UPDATE_TOOL_ID]: true },
      },
      url: `/api/agents/${agentId}`,
    })

    assert.equal(response.statusCode, 400, response.body)
    assert.equal(response.json().error.code, 'TOOL_POLICY_PROTECTED_INPUT')
    assert.equal(state.updateCalls, 0)
  } finally {
    await state.app.close()
  }
})

test('owner stale PUT preserves protected grants and provenance markers', async () => {
  const state = makeApp('owner', [
    makeAgent(agentId, organizationId, {
      [marker]: true,
      [projectedPolicyKey]: true,
      [DEEP_WATER_RUN_UPDATE_TOOL_ID]: true,
      old_ordinary_key: true,
    }),
  ])
  try {
    const response = await state.app.inject({
      method: 'PUT',
      payload: { toolPolicy: { web_search: false } },
      url: `/api/agents/${agentId}`,
    })

    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual(response.json().data.toolPolicy, {
      [projectedPolicyKey]: true,
      [DEEP_WATER_RUN_UPDATE_TOOL_ID]: true,
      web_search: false,
    })
    assert.equal(state.agents.get(agentId)?.toolPolicy[marker], true)
    assert.equal(state.updateCalls, 1)
  } finally {
    await state.app.close()
  }
})

test('generic create rejects explicit-grant policy input for every role', async () => {
  for (const role of ['member', 'owner'] as const) {
    const state = makeApp(role, [])
    try {
      const response = await state.app.inject({
        method: 'POST',
        payload: {
          name: 'Escalated agent',
          toolPolicy: { [DEEP_WATER_RUN_UPDATE_TOOL_ID]: true },
        },
        url: '/api/agents',
      })

      assert.equal(response.statusCode, 400, response.body)
      assert.equal(state.createCalls, 0)
    } finally {
      await state.app.close()
    }
  }
})

test('generic create rejects client-supplied parent lineage before looking up an agent', async () => {
  const state = makeApp('owner', [
    makeAgent(foreignAgentId, otherOrganizationId),
  ])
  try {
    const response = await state.app.inject({
      method: 'POST',
      payload: {
        name: 'Cross-organization child',
        parentAgentId: foreignAgentId,
      },
      url: '/api/agents',
    })

    assert.equal(response.statusCode, 400, response.body)
    assert.equal(
      response.json().error.code,
      'VALIDATION_ERROR',
    )
    assert.equal(state.createCalls, 0)
  } finally {
    await state.app.close()
  }
})

test('generic PUT cannot edit a foreign-organization agent', async () => {
  const state = makeApp('owner', [
    makeAgent(foreignAgentId, otherOrganizationId),
  ])
  try {
    const response = await state.app.inject({
      method: 'PUT',
      payload: { name: 'Stolen' },
      url: `/api/agents/${foreignAgentId}`,
    })

    assert.equal(response.statusCode, 404, response.body)
    assert.equal(state.updateCalls, 0)
  } finally {
    await state.app.close()
  }
})

test('clone keeps todosEnabled and ordinary policy while stripping protected keys', async () => {
  const source = {
    ...makeAgent(agentId, organizationId, {
      [marker]: true,
      [projectedPolicyKey]: true,
      [DEEP_WATER_RUN_UPDATE_TOOL_ID]: true,
      web_search: false,
    }),
    todosEnabled: true,
  }
  const state = makeApp('member', [source])
  try {
    const response = await state.app.inject({
      method: 'POST',
      url: `/api/agents/${agentId}/clone`,
    })

    assert.equal(response.statusCode, 201, response.body)
    assert.equal(response.json().data.todosEnabled, true)
    assert.deepEqual(response.json().data.toolPolicy, { web_search: false })
    const cloned = [...state.agents.values()].find((agent) => agent.id !== agentId)
    assert.ok(cloned)
    assert.equal(cloned?.organizationId, organizationId)
    assert.equal(cloned?.projectId, projectId)
    assert.equal(cloned?.teamId, teamId)
    assert.equal(cloned?.todosEnabled, true)
    assert.deepEqual(state.skillPolicies.get(cloned.id), {
      agentId: cloned.id, mode: 'all_published', unavailableSelections: [],
    })
    assert.equal(state.createCalls, 1)
  } finally {
    await state.app.close()
  }
})
