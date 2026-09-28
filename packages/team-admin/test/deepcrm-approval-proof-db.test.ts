import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { consumeDeepCrmApprovalProof } from '../src/policy-check.js'
import { pruneAgentToolPolicyKeys } from '../src/agent-tool-policy-core.js'

/**
 * The DeepCRM continuation's proof claim, and the policy-key sweep a retired
 * DeepCRM tool leaves behind, against a real database: both are single
 * conditional statements whose whole point is what Postgres does with two of
 * them.
 */
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Seed = {
  prisma: PrismaClient
  ids: Record<'organization' | 'project' | 'team' | 'channel' | 'thread' | 'agent' | 'parked' | 'continuation' | 'stranger', string>
  cleanup: () => Promise<void>
}

const seed = async (): Promise<Seed> => {
  const prisma = new PrismaClient()
  const ids = {
    organization: randomUUID(), project: randomUUID(), team: randomUUID(), channel: randomUUID(),
    thread: randomUUID(), agent: randomUUID(), parked: randomUUID(), continuation: randomUUID(),
    stranger: randomUUID(),
  }
  const statements: Array<[string, unknown[]]> = [
    [`INSERT INTO organizations (id, name, created_at, updated_at) VALUES ($1::uuid, 'DeepCRM proof', now(), now())`, [ids.organization]],
    [`INSERT INTO projects (id, name, organization_id, created_at, updated_at) VALUES ($1::uuid, 'P', $2::uuid, now(), now())`, [ids.project, ids.organization]],
    [`INSERT INTO teams (id, name, project_id, created_at, updated_at) VALUES ($1::uuid, 'T', $2::uuid, now(), now())`, [ids.team, ids.project]],
    [`INSERT INTO channels (id, label, slug, organization_id, project_id, team_id, created_at, updated_at)
      VALUES ($1::uuid, 'C', $2, $3::uuid, $4::uuid, $5::uuid, now(), now())`, [ids.channel, `c-${ids.channel}`, ids.organization, ids.project, ids.team]],
    [`INSERT INTO threads (id, channel_id, created_at, updated_at) VALUES ($1::uuid, $2::uuid, now(), now())`, [ids.thread, ids.channel]],
    [`INSERT INTO agents (id, name, organization_id, team_id, updated_at) VALUES ($1::uuid, 'A', $2::uuid, $3::uuid, now())`, [ids.agent, ids.organization, ids.team]],
    // Terminal statuses, so no run sweep in a concurrently running suite picks them up.
    [`INSERT INTO runs (id, agent_id, thread_id, status) VALUES ($1::uuid, $2::uuid, $3::uuid, 'completed')`, [ids.parked, ids.agent, ids.thread]],
    [`INSERT INTO runs (id, agent_id, thread_id, status, continuation_of_run_id)
      VALUES ($1::uuid, $2::uuid, $3::uuid, 'completed', $4::uuid)`, [ids.continuation, ids.agent, ids.thread, ids.parked]],
    [`INSERT INTO runs (id, agent_id, thread_id, status) VALUES ($1::uuid, $2::uuid, $3::uuid, 'completed')`, [ids.stranger, ids.agent, ids.thread]],
  ]
  for (const [text, values] of statements) await prisma.$executeRawUnsafe(text, ...values)
  return {
    prisma,
    ids,
    cleanup: async () => {
      await prisma.$executeRawUnsafe('DELETE FROM organizations WHERE id = $1::uuid', ids.organization)
      await prisma.$disconnect()
    },
  }
}

const withSeed = (name: string, body: (s: Seed) => Promise<void>): void => {
  runDatabaseTest(name, async () => {
    const s = await seed()
    try {
      await body(s)
    } finally {
      await s.cleanup()
    }
  })
}

const approval = (s: Seed, status: 'pending' | 'approved' | 'rejected', note: string | null = null) =>
  s.prisma.approvalRequest.create({
    data: {
      action: 'deepcrm.tool.continue',
      agentId: s.ids.agent,
      argsHash: 'hash',
      continuationToken: randomUUID(),
      expiresAt: new Date(Date.now() + 60_000),
      organizationId: s.ids.organization,
      reason: 'Approve merging B into A?',
      requesterId: s.ids.agent,
      resolutionNote: note,
      resumeState: { deepCrm: { requestState: 'sealed' } },
      runId: s.ids.parked,
      status,
      toolName: 'crm_merge_records',
    },
  })

withSeed('a decided DeepCRM proof is consumed once, by the parked run\'s continuation only', async (s) => {
  const approved = await approval(s, 'approved', 'Looks right')
  const claim = (overrides: Partial<Parameters<typeof consumeDeepCrmApprovalProof>[1]> = {}) =>
    consumeDeepCrmApprovalProof(s.prisma, {
      approvalId: approved.id,
      organizationId: s.ids.organization,
      proof: approved.continuationToken,
      runId: s.ids.continuation,
      ...overrides,
    })

  assert.equal(await claim({ proof: randomUUID() }), null, 'a wrong proof claims nothing')
  assert.equal(await claim({ runId: s.ids.stranger }), null, 'another run is not the continuation')
  assert.equal(await claim({ organizationId: randomUUID() }), null, 'another organisation claims nothing')

  const [first, second] = await Promise.all([claim(), claim()])
  const claimed = [first, second].filter((result) => result !== null)
  assert.equal(claimed.length, 1, 'two workers racing on one proof: exactly one wins')
  assert.deepEqual(claimed[0], {
    resumeState: { deepCrm: { requestState: 'sealed' } },
    status: 'approved',
    resolutionNote: 'Looks right',
  })
  assert.equal(await claim(), null, 'a redelivered job re-issues nothing')
  const row = await s.prisma.approvalRequest.findUniqueOrThrow({ where: { id: approved.id } })
  assert.ok(row.proofConsumedAt)
})

withSeed('a rejection is claimed too, and a pending request is never claimable', async (s) => {
  const rejected = await approval(s, 'rejected', 'Wrong survivor')
  const pending = await approval(s, 'pending')
  const claim = (row: { id: string; continuationToken: string }) => consumeDeepCrmApprovalProof(s.prisma, {
    approvalId: row.id,
    organizationId: s.ids.organization,
    proof: row.continuationToken,
    runId: s.ids.continuation,
  })
  assert.equal((await claim(rejected))?.status, 'rejected')
  assert.equal(await claim(pending), null)
  const untouched = await s.prisma.approvalRequest.findUniqueOrThrow({ where: { id: pending.id } })
  assert.equal(untouched.proofConsumedAt, null)
})

withSeed('pruning deleted rows removes their keys from every agent and nothing else', async (s) => {
  const [goneA, goneB, kept] = [randomUUID(), randomUUID(), randomUUID()]
  const other = await s.prisma.agent.create({
    data: { name: 'B', organizationId: s.ids.organization, toolPolicy: { [goneB]: false, delegate: true } },
  })
  const untouched = await s.prisma.agent.create({
    data: { name: 'C', organizationId: s.ids.organization, toolPolicy: { [kept]: true } },
  })
  await s.prisma.agent.update({
    where: { id: s.ids.agent },
    data: { toolPolicy: { [goneA]: true, [kept]: false, web_search: true } },
  })

  const pruned = await s.prisma.$transaction((tx) => pruneAgentToolPolicyKeys(tx, [goneA, goneB, goneA]))
  assert.deepEqual(new Set(pruned), new Set([s.ids.agent, other.id]))

  const policy = async (id: string) =>
    (await s.prisma.agent.findUniqueOrThrow({ where: { id }, select: { toolPolicy: true } })).toolPolicy
  assert.deepEqual(await policy(s.ids.agent), { [kept]: false, web_search: true })
  assert.deepEqual(await policy(other.id), { delegate: true })
  assert.deepEqual(await policy(untouched.id), { [kept]: true })
  assert.deepEqual(await s.prisma.$transaction((tx) => pruneAgentToolPolicyKeys(tx, [])), [])
})
