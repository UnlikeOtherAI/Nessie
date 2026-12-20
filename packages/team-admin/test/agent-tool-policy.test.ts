import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'

import {
  AGENT_TOOL_POLICY_ERROR_CODES,
  AgentToolPolicyError,
} from '../src/agent-tool-policy-core.js'
import {
  listAgentToolPolicyTargets,
  mutateAgentToolPolicy,
} from '../src/agent-tool-policy.js'

const ORG_ID = '00000000-0000-4000-8000-000000000010'
const USER_ID = '00000000-0000-4000-8000-000000000020'
const TEAM_ID = '00000000-0000-4000-8000-000000000030'
const ACTIVE_AGENT_ID = '00000000-0000-4000-8000-000000000001'
const RETIRED_AGENT_ID = '00000000-0000-4000-8000-000000000002'

type AgentRow = {
  agentKind: 'personal_assistant' | 'shared'
  deletedAt: Date | null
  id: string
  name: string
  organizationId: string
  role: string
  toolPolicy: Record<string, boolean>
}

const makeAgent = (overrides: Partial<AgentRow> & { id: string; name: string }): AgentRow => ({
  agentKind: 'shared',
  deletedAt: null,
  organizationId: ORG_ID,
  role: 'assistant',
  toolPolicy: {},
  ...overrides,
})

test('listAgentToolPolicyTargets filters out soft-deleted (retired) agents', async () => {
  const rows: AgentRow[] = [
    makeAgent({ id: ACTIVE_AGENT_ID, name: 'Active Helper' }),
    makeAgent({
      deletedAt: new Date('2026-09-01T00:00:00Z'),
      id: RETIRED_AGENT_ID,
      name: 'Retired Agent',
    }),
  ]
  let capturedWhere: Record<string, unknown> | undefined
  const prisma = {
    agent: {
      findMany: async ({ where }: { where: Record<string, unknown> }) => {
        capturedWhere = where
        return rows.filter((row) =>
          row.organizationId === where.organizationId
          && (!('deletedAt' in where) || row.deletedAt === where.deletedAt))
      },
    },
  } as unknown as PrismaClient

  const targets = await listAgentToolPolicyTargets(prisma, ORG_ID, USER_ID, TEAM_ID)

  assert.equal(capturedWhere?.deletedAt, null)
  assert.deepEqual(
    targets.map((target) => target.id),
    [ACTIVE_AGENT_ID],
  )
})

test('mutateAgentToolPolicy rejects soft-deleted (retired) agents as targets', async () => {
  const retired = makeAgent({
    deletedAt: new Date('2026-09-01T00:00:00Z'),
    id: RETIRED_AGENT_ID,
    name: 'Retired Agent',
  })
  let capturedWhere: Record<string, unknown> | undefined
  let updateCalls = 0
  const tx = {
    $executeRaw: async () => 0,
    agent: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        capturedWhere = where
        if (
          where.id === retired.id
          && where.organizationId === retired.organizationId
          && (!('deletedAt' in where) || retired.deletedAt === where.deletedAt)
        ) {
          return retired
        }
        return null
      },
      update: async () => {
        updateCalls += 1
        return retired
      },
    },
    executorStandingPolicy: { findMany: async () => [] },
  }
  const prisma = {
    $transaction: async <T>(action: (client: typeof tx) => Promise<T>) => action(tx),
  } as unknown as PrismaClient

  await assert.rejects(
    () =>
      mutateAgentToolPolicy(prisma, {
        actorTeamId: TEAM_ID,
        actorUserId: USER_ID,
        agentId: RETIRED_AGENT_ID,
        organizationId: ORG_ID,
        update: (current) => ({ ...current, browser_open: true }),
      }),
    (error: unknown) =>
      error instanceof AgentToolPolicyError
      && error.code === AGENT_TOOL_POLICY_ERROR_CODES.AGENT_NOT_FOUND,
  )
  assert.equal(capturedWhere?.deletedAt, null)
  assert.equal(updateCalls, 0)
})
