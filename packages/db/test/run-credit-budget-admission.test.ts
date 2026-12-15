import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { Prisma, PrismaClient } from '@prisma/client'
import type { RunExecuteJobPayload } from '@nessie/schemas'

import { recordRunAdmission } from '../src/independent-run-admission.js'
import { enqueueRunExecution } from '../src/queue.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

runDatabaseTest('a capped run is admitted claimable, with its cap frozen as advice', async () => {
  const prisma = new PrismaClient()
  try {
    await assert.rejects(prisma.$transaction(async (tx) => {
      const organization = await tx.organization.create({ data: {
        name: `credit-budget-admission-${randomUUID()}`, externalOrgId: `org_${randomUUID()}`,
      } })
      const project = await tx.project.create({ data: {
        name: 'Billing proof', organizationId: organization.id,
      } })
      const team = await tx.team.create({ data: {
        name: 'Billing proof', projectId: project.id,
        externalOrgId: organization.externalOrgId, externalTeamId: `team_${randomUUID()}`,
      } })
      const [channel, agent] = await Promise.all([
        tx.channel.create({ data: {
          label: 'billing', slug: `billing-${randomUUID()}`,
          organizationId: organization.id, projectId: project.id, teamId: team.id,
        } }),
        tx.agent.create({ data: { name: 'Billing proof', organizationId: organization.id } }),
      ])
      const thread = await tx.thread.create({ data: { channelId: channel.id, title: 'Billing proof' } })
      const run = await tx.run.create({ data: {
        agentId: agent.id, threadId: thread.id, status: 'pending',
      } })

      const actorContext = {
        actor: { actorId: randomUUID(), actorType: 'user', roles: ['member'] },
        tenant: { organizationId: organization.id, teamId: team.id },
        actionContext: { requestId: randomUUID(), uoaIdentity: {
          subject: 'uoa-owner', organizationId: organization.externalOrgId,
          teamId: team.externalTeamId, tokenVersion: 7,
        } },
      }
      const payload = {
        actorContext, creditBudgetAuthorizerContext: actorContext,
        creditBudgetIntent: { limitCredits: '12.125' },
        agentId: agent.id, runId: run.id, threadId: thread.id,
      } as RunExecuteJobPayload
      const key = `test-run-cap:${run.id}`

      await recordRunAdmission(tx, run.id, true)
      assert.equal(await enqueueRunExecution(tx, payload, key), true)
      assert.equal(await enqueueRunExecution(tx, payload, key), false)
      const job = await tx.queueJob.findUniqueOrThrow({ where: { idempotencyKey: key } })
      // A cap never holds a run: no preparation job, and the run job is pending.
      assert.equal(job.status, 'pending')
      assert.deepEqual((job.payload as { creditBudgetIntent: unknown }).creditBudgetIntent,
        { limitCredits: '12.125' })
      assert.equal(await tx.queueJob.count({ where: {
        idempotencyKey: `run-credit-budget:${run.id}`,
      } }), 0)
      const origin = await tx.runBillingOrigin.findUniqueOrThrow({ where: { runId: run.id } })
      assert.equal(origin.ownerSubject, 'uoa-owner')
      assert.equal(origin.budgetRunId, run.id)

      // The production queue claim predicate admits it at once.
      const claimable = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT id FROM queue_jobs WHERE id = ${job.id}::uuid
          AND status = 'pending' AND enqueued_at <= now() FOR UPDATE SKIP LOCKED`)
      assert.deepEqual(claimable.map((row) => row.id), [job.id])

      // The one queue choke point freezes the smaller of the agent default and
      // an explicit cap for every producer, and none of them is held.
      await tx.agent.update({ where: { id: agent.id },
        data: { defaultRunCreditCap: new Prisma.Decimal('1.5') } })
      for (const [origin, explicit, expected] of [
        ['manual', undefined, '1.5'],
        ['scheduled', '3', '1.5'],
        ['delegated', '0.75', '0.75'],
        ['background', '0', '0'],
      ] as const) {
        const nextRun = await tx.run.create({ data: {
          agentId: agent.id, threadId: thread.id, status: 'pending',
        } })
        await recordRunAdmission(tx, nextRun.id, true)
        const nextPayload = { ...payload, runId: nextRun.id,
          ...(explicit === undefined ? { creditBudgetIntent: undefined }
            : { creditBudgetIntent: { limitCredits: explicit } }) } as RunExecuteJobPayload
        const nextKey = `test-${origin}-cap:${nextRun.id}`
        assert.equal(await enqueueRunExecution(tx, nextPayload, nextKey), true)
        const nextJob = await tx.queueJob.findUniqueOrThrow({ where: { idempotencyKey: nextKey } })
        const nextIntent = (nextJob.payload as { creditBudgetIntent: { limitCredits: string } })
          .creditBudgetIntent.limitCredits
        assert.equal(Number(nextIntent), Number(expected), origin)
        assert.equal(nextJob.status, 'pending', origin)
        assert.equal(await tx.queueJob.count({ where: {
          idempotencyKey: `run-credit-budget:${nextRun.id}`,
        } }), 0, origin)
      }
      await tx.thread.delete({ where: { id: thread.id } })
      assert.equal(await tx.run.findUnique({ where: { id: run.id } }), null)
      const retainedOrigin = await tx.runBillingOrigin.findUniqueOrThrow({ where: { runId: run.id } })
      assert.equal(retainedOrigin.ownerSubject, 'uoa-owner')
      assert.equal(retainedOrigin.budgetRunId, run.id)
      await tx.$executeRawUnsafe('SAVEPOINT refuse_delete')
      await assert.rejects(tx.runBillingOrigin.delete({ where: { runId: run.id } }),
        /captured run billing origin cannot be deleted/)
      await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT refuse_delete')
      throw new Error('roll back billing fixture')
    }, { timeout: 20_000 }), /roll back billing fixture/)
  } finally {
    await prisma.$disconnect()
  }
})
