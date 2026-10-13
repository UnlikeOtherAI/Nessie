import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { Prisma, PrismaClient } from '@prisma/client'
import { enqueueRunExecution } from '@nessie/db'
import type { RunExecuteJobPayload } from '@nessie/schemas'

import { listHeldRunCreditBudgets, retryHeldRunCreditBudget } from '../src/services/held-run-credit-budgets.js'

// The held-run list and retry read a run's `run.execute` job through the typed
// link `queue_jobs.run_id` (docs/plans/2026-10-12-run-liveness-and-ownership.md,
// D1), so they are asserted against the real SQL here. The proof that they read
// the link and not the payload: the held job's payload stops naming its run and
// both still find it. Everything runs in one transaction that is rolled back —
// a captured billing origin cannot be deleted.

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

runDatabaseTest('held runs are found through the typed run link', async () => {
  const prisma = new PrismaClient()
  try {
    await assert.rejects(prisma.$transaction(async (tx) => {
      const organization = await tx.organization.create({ data: {
        name: `held-run-link-${randomUUID()}`, externalOrgId: `org_${randomUUID()}`,
      } })
      const project = await tx.project.create({ data: { name: 'Held runs', organizationId: organization.id } })
      const team = await tx.team.create({ data: {
        name: 'Held runs', projectId: project.id,
        externalOrgId: organization.externalOrgId, externalTeamId: `team_${randomUUID()}`,
      } })
      const channel = await tx.channel.create({ data: {
        label: 'held', slug: `held-${randomUUID()}`,
        organizationId: organization.id, projectId: project.id, teamId: team.id,
      } })
      const agent = await tx.agent.create({ data: { name: 'Held runs', organizationId: organization.id } })
      const thread = await tx.thread.create({ data: { channelId: channel.id, title: 'Held runs' } })
      const run = await tx.run.create({ data: { agentId: agent.id, threadId: thread.id, status: 'pending' } })
      const subject = { organizationId: organization.externalOrgId!, teamId: team.externalTeamId! }
      const actorContext = {
        actor: { actorId: randomUUID(), actorType: 'user', roles: ['member'] },
        tenant: { organizationId: organization.id, teamId: team.id },
        actionContext: { requestId: randomUUID(), uoaIdentity: {
          subject: 'uoa-owner', organizationId: subject.organizationId, teamId: subject.teamId, tokenVersion: 7,
        } },
      }
      assert.equal(await enqueueRunExecution(tx, {
        actorContext, creditBudgetAuthorizerContext: actorContext,
        creditBudgetIntent: { limitCredits: '12' },
        agentId: agent.id, runId: run.id, threadId: thread.id,
      } as RunExecuteJobPayload, `held-run-link:${run.id}`), true)
      const held = await tx.queueJob.findUniqueOrThrow({ where: { idempotencyKey: `held-run-link:${run.id}` } })
      assert.equal(held.runId, run.id)
      await tx.$executeRaw(Prisma.sql`UPDATE queue_jobs SET payload = payload - 'runId' WHERE id = ${held.id}::uuid`)

      // The conversation check is the run-access gate's own business; it is
      // answered here so the rows the SQL found are what the list returns.
      const reader = {
        $queryRaw: tx.$queryRaw.bind(tx),
        run: { findFirst: async () => ({ id: run.id, threadId: thread.id,
          thread: { channelId: channel.id, channel: { dashboardId: null, systemChannelType: null } } }) },
      }
      const listed = await listHeldRunCreditBudgets(reader as never, actorContext as never, subject, 'uoa-owner', true)
      assert.deepEqual(listed.runs.map((entry) => [entry.run_id, entry.limit_credits, entry.status]),
        [[run.id, '12', 'preparing']], 'the held run was not found through its link')

      const transaction = { $transaction: async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx) }
      assert.deepEqual(
        await retryHeldRunCreditBudget(transaction as never, actorContext as never, subject, run.id, 'uoa-owner', true),
        { status: 'preparing' },
      )
      throw new Error('roll back held-run fixture')
    }, { timeout: 30_000 }), /roll back held-run fixture/)
  } finally {
    await prisma.$disconnect()
  }
})
