import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { Prisma, PrismaClient } from '@prisma/client'
import type { RunExecuteJobPayload } from '@nessie/schemas'

import { enqueueRunExecution } from '../src/queue.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

runDatabaseTest('a capped run and its admission are one durable queue unit', async (t) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: {
    name: `credit-budget-admission-${randomUUID()}`, externalOrgId: `org_${randomUUID()}`,
  } })
  const project = await prisma.project.create({ data: {
    name: 'Billing proof', organizationId: organization.id,
  } })
  const team = await prisma.team.create({ data: {
    name: 'Billing proof', projectId: project.id,
    externalOrgId: organization.externalOrgId, externalTeamId: `team_${randomUUID()}`,
  } })
  const [channel, agent] = await Promise.all([
    prisma.channel.create({ data: {
      label: 'billing', slug: `billing-${randomUUID()}`,
      organizationId: organization.id, projectId: project.id, teamId: team.id,
    } }),
    prisma.agent.create({ data: { name: 'Billing proof', organizationId: organization.id } }),
  ])
  const thread = await prisma.thread.create({ data: { channelId: channel.id, title: 'Billing proof' } })
  const run = await prisma.run.create({ data: {
    agentId: agent.id, threadId: thread.id, status: 'pending',
  } })
  t.after(async () => {
    await prisma.$executeRaw(Prisma.sql`
      DELETE FROM queue_jobs WHERE payload->>'runId' = ${run.id}`)
    await prisma.run.delete({ where: { id: run.id } })
    await prisma.thread.delete({ where: { id: thread.id } })
    await prisma.channel.delete({ where: { id: channel.id } })
    await prisma.agent.delete({ where: { id: agent.id } })
    await prisma.team.delete({ where: { id: team.id } })
    await prisma.project.delete({ where: { id: project.id } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.$disconnect()
  })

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

  await assert.rejects(prisma.$transaction(async (tx) => {
    await enqueueRunExecution(tx, payload, key)
    throw new Error('roll back admission')
  }), /roll back admission/)
  assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: key } }), 0)
  assert.equal(await prisma.queueJob.count({ where: {
    idempotencyKey: `run-credit-budget:${run.id}`,
  } }), 0)

  assert.equal(await prisma.$transaction((tx) => enqueueRunExecution(tx, payload, key)), true)
  assert.equal(await prisma.$transaction((tx) => enqueueRunExecution(tx, payload, key)), false)
  const held = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: key } })
  const prepare = await prisma.queueJob.findUniqueOrThrow({ where: {
    idempotencyKey: `run-credit-budget:${run.id}`,
  } })
  assert.equal(held.status, 'budget_held')
  assert.equal(prepare.status, 'pending')
  assert.equal((prepare.payload as { runId: string }).runId, run.id)
  const origin = await prisma.runBillingOrigin.findUniqueOrThrow({ where: { runId: run.id } })
  assert.equal(origin.ownerSubject, 'uoa-owner')
  assert.equal(origin.budgetRunId, run.id)

  // The production queue claim predicate admits pending, never budget_held.
  const claimable = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT id FROM queue_jobs WHERE id = ${held.id}::uuid
      AND status = 'pending' AND enqueued_at <= now() FOR UPDATE SKIP LOCKED`)
  assert.equal(claimable.length, 0)
  await prisma.queueJob.updateMany({ where: { id: held.id, status: 'budget_held' },
    data: { status: 'pending' } })
  const released = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT id FROM queue_jobs WHERE id = ${held.id}::uuid
      AND status = 'pending' AND enqueued_at <= now() FOR UPDATE SKIP LOCKED`)
  assert.deepEqual(released.map((row) => row.id), [held.id])
})
