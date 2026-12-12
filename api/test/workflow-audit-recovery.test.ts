import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Prisma } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createWorkflowTrigger, startWorkflowRunForActor, sweepQueuedWorkflowRuns } from '@nessie/team-admin'
import { cancelWorkflowRun, skipWorkflowStepRun, unblockWorkflowStepRun } from '../src/services/workflow-run-controls.js'
import { retryWorkflowRun } from '../src/services/workflow-runs.js'
import { updateWorkflowInstallation } from '../src/services/workflow-templates.js'
import { dispatchAgentTrigger } from '../src/services/trigger-dispatch.js'
import { listScheduledTriggers } from '../src/services/trigger-crud.js'
import { sweepWorkflowExecutionIdentityFailures } from '../src/services/workflow-execution-recovery.js'

import { seedWorkflowAudit as seed } from './support/workflow-audit-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('workflow mutations and schedules enforce selected-team boundaries for owners', async (t) => {
  const { prisma, actor, installation, other, org, team } = await seed(t)
  assert.ok(await updateWorkflowInstallation(prisma, actor, installation.id, { status: 'active' }))
  assert.equal(await updateWorkflowInstallation(prisma, actor, other.id, { status: 'paused' }), null)
  assert.equal(await startWorkflowRunForActor(prisma, actor, other.id, {}), null)
  const run = await prisma.workflowRun.create({ data: { organizationId: org.id, installationId: other.id,
    startedByActorType: 'user', startedByActorId: actor.actor.actorId, status: 'failed' } })
  assert.equal(await cancelWorkflowRun(prisma, actor, run.id), null)
  assert.equal(await retryWorkflowRun(prisma, actor, run.id), null)
  const schedule = { type: 'interval' as const, config: { interval_minutes: 5 } }
  assert.ok(await createWorkflowTrigger(prisma, installation.id, schedule, { actorContext: actor }))
  assert.equal(await createWorkflowTrigger(prisma, other.id, schedule, { actorContext: actor }), null)
  await prisma.agentTrigger.create({ data: { workflowInstallationId: other.id, type: 'interval',
    enabled: true, status: 'active', nextRunAt: new Date(Date.now() + 60_000) } })
  const listed = await listScheduledTriggers(prisma, { limit: 50, organizationId: org.id,
    teamId: team.id, userId: actor.actor.actorId })
  assert.ok(listed.some((trigger) => trigger.workflowInstallationId === installation.id))
  assert.equal(listed.some((trigger) => trigger.workflowInstallationId === other.id), false)
})

dbTest('queued release recovers under the original starter and reserves its pending slot', async (t) => {
  const { prisma, actor, installation } = await seed(t)
  const first = await startWorkflowRunForActor(prisma, actor, installation.id, {})
  const second = await startWorkflowRunForActor(prisma, actor, installation.id, {})
  assert.ok(first && second)
  assert.equal(second.summary, 'skipped_overlap:queued')
  assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: `workflow-run:start:${second.id}` } }), 0)
  // A process died between finishing the first run and releasing the next.
  await prisma.workflowRun.update({ where: { id: first.id }, data: { status: 'completed', finishedAt: new Date() } })
  await sweepQueuedWorkflowRuns(prisma)
  await sweepQueuedWorkflowRuns(prisma)
  const job = await prisma.queueJob.findUniqueOrThrow({
    where: { idempotencyKey: `workflow-run:start:${second.id}` } })
  assert.equal((job.payload as { actorContext: AuthorizedActionContext }).actorContext.actor.actorId,
    actor.actor.actorId)
  const third = await startWorkflowRunForActor(prisma, actor, installation.id, {})
  assert.equal(third!.summary, 'skipped_overlap:queued', 'released pending work reserves the slot')
})

dbTest('missing historical proof preserves its run without starving a later eligible queued run', async (t) => {
  const { prisma, actor, installation } = await seed(t)
  const missing = await prisma.workflowRun.create({ data: {
    organizationId: actor.tenant.organizationId, installationId: installation.id,
    startedByActorId: actor.actor.actorId, startedByActorType: 'user', summary: 'skipped_overlap:queued',
    createdAt: new Date(Date.now() - 2000),
  } })
  const eligible = await prisma.workflowRun.create({ data: {
    organizationId: actor.tenant.organizationId, installationId: installation.id,
    startedByActorId: actor.actor.actorId, startedByActorType: 'user', summary: 'skipped_overlap:queued',
    executionActorContext: actor, createdAt: new Date(Date.now() - 1000),
  } })
  await sweepQueuedWorkflowRuns(prisma)
  await sweepQueuedWorkflowRuns(prisma)
  const intact = await prisma.workflowRun.findUniqueOrThrow({ where: { id: missing.id } })
  assert.equal(intact.status, 'pending')
  assert.equal(intact.summary, 'skipped_overlap:queued')
  assert.equal(intact.executionActorContext, null)
  assert.ok(intact.executionRecoveryRetryAt && intact.executionRecoveryRetryAt > new Date())
  assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: `workflow-run:start:${missing.id}` } }), 0)
  assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: `workflow-run:start:${eligible.id}` } }), 1)
  assert.equal((await prisma.workflowRun.findUniqueOrThrow({ where: { id: eligible.id } })).summary, null)
})

dbTest('a legacy backlog beyond one batch reaches eligible work at real sixty-second recovery ticks', async (t) => {
  const { prisma, actor, installation } = await seed(t)
  const now = Date.now()
  t.mock.timers.enable({ apis: ['Date'], now })
  const missingIds: string[] = []
  for (let index = 0; index < 10; index += 1) {
    const run = await prisma.workflowRun.create({ data: {
      organizationId: actor.tenant.organizationId, installationId: installation.id,
      startedByActorId: actor.actor.actorId, startedByActorType: 'user', summary: 'skipped_overlap:queued',
      createdAt: new Date(now - 20_000 + index * 1000),
    } })
    missingIds.push(run.id)
  }
  const ready = await prisma.workflowRun.create({ data: {
    organizationId: actor.tenant.organizationId, installationId: installation.id,
    startedByActorId: actor.actor.actorId, startedByActorType: 'user', summary: 'skipped_overlap:queued',
    executionActorContext: actor, createdAt: new Date(now - 1000),
  } })
  await sweepQueuedWorkflowRuns(prisma)
  assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: `workflow-run:start:${ready.id}` } }), 0)
  t.mock.timers.tick(60_000)
  await sweepQueuedWorkflowRuns(prisma)
  t.mock.timers.tick(60_000)
  await sweepQueuedWorkflowRuns(prisma)
  assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: `workflow-run:start:${ready.id}` } }), 1)
  assert.equal(await prisma.workflowRun.count({ where: { id: { in: missingIds }, status: 'pending',
    executionActorContext: { equals: Prisma.DbNull }, summary: 'skipped_overlap:queued' } }), 10)
})

dbTest('manual trigger dispatch follows overlap admission before any worker starts', async (t) => {
  const { prisma, actor, installation } = await seed(t)
  await prisma.workflowInstallation.update({ where: { id: installation.id },
    data: { concurrency: { limit: 1, onOverlap: 'skip' } } })
  const trigger = await prisma.agentTrigger.create({ data: { workflowInstallationId: installation.id, type: 'manual' } })
  const fire = (dedupeKey: string) => dispatchAgentTrigger(prisma, { triggerId: trigger.id,
    actorContext: actor, source: 'manual', dedupeKey,
  } as Parameters<typeof dispatchAgentTrigger>[1])
  assert.equal((await fire('first')).kind, 'queued')
  assert.equal((await fire('overlap')).kind, 'rejected')
  assert.equal((await fire('overlap')).kind, 'rejected', 'a skipped delivery is an idempotent decision')
  assert.equal(await prisma.workflowRun.count({ where: { installationId: installation.id } }), 1)
  assert.equal(await prisma.agentTriggerDelivery.count({ where: { triggerId: trigger.id, status: 'skipped_overlap' } }), 1)
})

dbTest('historical execution proof cannot select a sibling team for the same starter', async (t) => {
  const { prisma, actor, installation, sibling } = await seed(t)
  const withheld = await prisma.workflowRun.create({ data: {
    organizationId: actor.tenant.organizationId, installationId: installation.id,
    startedByActorType: 'user', startedByActorId: actor.actor.actorId, summary: 'skipped_overlap:queued',
    executionActorContext: { ...actor, tenant: { ...actor.tenant, teamId: sibling.id } },
  } })
  await sweepQueuedWorkflowRuns(prisma)
  assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: `workflow-run:start:${withheld.id}` } }), 0)
  assert.equal((await prisma.workflowRun.findUniqueOrThrow({ where: { id: withheld.id } })).status, 'pending')
})

dbTest('a retry reason cannot impersonate a withheld reservation', async (t) => {
  const { prisma, actor, installation } = await seed(t)
  const original = await startWorkflowRunForActor(prisma, actor, installation.id, {})
  assert.ok(original)
  await prisma.workflowRun.update({ where: { id: original.id }, data: { status: 'failed' } })
  const retry = await retryWorkflowRun(prisma, actor, original.id, { reason: 'skipped_overlap:queued' })
  assert.ok(retry)
  const persisted = await prisma.workflowRun.findUniqueOrThrow({ where: { id: retry.id } })
  assert.equal(persisted.summary, 'skipped_overlap:queued')
  assert.ok(persisted.executionAdmittedAt)
  const next = await startWorkflowRunForActor(prisma, actor, installation.id, {})
  assert.ok(next)
  assert.equal((await prisma.workflowRun.findUniqueOrThrow({ where: { id: next.id } })).executionAdmittedAt, null)
  await sweepQueuedWorkflowRuns(prisma)
  assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: `workflow-run:start:${next.id}` } }), 0)
  assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: `workflow-run:start:${retry.id}` } }), 1)
})

dbTest('historical retry identity failure recovers once without replaying executed steps', async (t) => {
  const { prisma, actor, installation } = await seed(t)
  const original = await startWorkflowRunForActor(prisma, actor, installation.id, {})
  assert.ok(original)
  await prisma.workflowRun.update({ where: { id: original.id }, data: {
    status: 'failed', summary: 'Workflow execution actor does not match its durable origin.', finishedAt: new Date(),
  } })
  await prisma.organizationMember.update({ where: { organizationId_userId: {
    organizationId: actor.tenant.organizationId, userId: actor.actor.actorId } }, data: { role: 'admin' } })
  await sweepWorkflowExecutionIdentityFailures(prisma)
  await sweepWorkflowExecutionIdentityFailures(prisma)
  const retries = await prisma.workflowRun.findMany({ where: { retriedFromWorkflowRunId: original.id } })
  assert.equal(retries.length, 1)
  assert.equal(retries[0]!.startedByActorId, actor.actor.actorId)
  assert.equal(retries[0]!.retriedByActorId, installation.id)
  assert.equal(retries[0]!.retriedByActorType, 'service')
  assert.deepEqual((retries[0]!.executionActorContext as AuthorizedActionContext).actor.roles, ['admin'])
})

dbTest('a malformed historical release job repairs itself; a valid dead job is preserved', async (t) => {
  const { prisma, actor, installation } = await seed(t)
  const run = await startWorkflowRunForActor(prisma, actor, installation.id, {})
  assert.ok(run)
  const key = `workflow-run:start:${run.id}`
  await prisma.queueJob.update({ where: { idempotencyKey: key }, data: {
    payload: { workflowRunId: run.id }, status: 'dead', attempt: 3,
  } })
  await sweepQueuedWorkflowRuns(prisma)
  const repaired = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: key } })
  assert.equal(repaired.status, 'pending')
  assert.equal(repaired.attempt, 0)
  assert.equal((repaired.payload as { actorContext: AuthorizedActionContext }).actorContext.actor.actorId,
    actor.actor.actorId)
  await prisma.queueJob.update({ where: { id: repaired.id }, data: { status: 'dead', attempt: 3 } })
  await sweepQueuedWorkflowRuns(prisma)
  assert.equal((await prisma.queueJob.findUniqueOrThrow({ where: { id: repaired.id } })).status, 'dead')
})

dbTest('historical recovery waits for live authority and never replays an executed workflow step', async (t) => {
  const { prisma, actor, installation } = await seed(t)
  const run = await startWorkflowRunForActor(prisma, actor, installation.id, {})
  assert.ok(run)
  await prisma.workflowRun.update({ where: { id: run.id }, data: { status: 'failed',
    summary: 'Workflow execution actor does not match its durable origin.', finishedAt: new Date() } })
  await prisma.organizationMember.update({ where: { organizationId_userId: {
    organizationId: actor.tenant.organizationId, userId: actor.actor.actorId } }, data: { role: 'member' } })
  await sweepWorkflowExecutionIdentityFailures(prisma)
  assert.equal(await prisma.workflowRun.count({ where: { retriedFromWorkflowRunId: run.id } }), 0)
  assert.equal((await prisma.workflowRun.findUniqueOrThrow({ where: { id: run.id } })).status, 'failed')
  await prisma.organizationMember.update({ where: { organizationId_userId: {
    organizationId: actor.tenant.organizationId, userId: actor.actor.actorId } }, data: { role: 'owner' } })
  await prisma.workflowStepRun.create({ data: { workflowRunId: run.id, sequence: 1, stepKey: 'read',
    title: 'Read', stepType: 'tool', status: 'completed', finishedAt: new Date() } })
  await sweepWorkflowExecutionIdentityFailures(prisma)
  assert.equal(await prisma.workflowRun.count({ where: { retriedFromWorkflowRunId: run.id } }), 0)
})

dbTest('simultaneous starts reserve one pending slot under the installation lock', async (t) => {
  const { prisma, actor, installation } = await seed(t)
  await prisma.workflowInstallation.update({ where: { id: installation.id },
    data: { concurrency: { limit: 1, onOverlap: 'skip' } } })
  let arrived = 0
  let release!: () => void
  const both = new Promise<void>((resolve) => { release = resolve })
  const overlapping = new Proxy(prisma, { get(target, key) {
    if (key !== '$transaction') return Reflect.get(target, key)
    return (body: (tx: import('@prisma/client').Prisma.TransactionClient) => Promise<unknown>) =>
      target.$transaction(async (tx) => {
        arrived += 1
        if (arrived === 2) release()
        await both
        return body(tx)
      })
  } })
  const results = await Promise.allSettled([
    startWorkflowRunForActor(overlapping, actor, installation.id, {}),
    startWorkflowRunForActor(overlapping, actor, installation.id, {}),
  ])
  assert.equal(arrived, 2)
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1)
  assert.equal(results.filter((result) => result.status === 'rejected').length, 1)
  assert.equal(await prisma.workflowRun.count({ where: { installationId: installation.id } }), 1)
})

dbTest('operator step edits continue under the starter while preserving operator access checks', async (t) => {
  const { prisma, actor, installation, other, org } = await seed(t)
  const run = await startWorkflowRunForActor(prisma, actor, installation.id, {})
  assert.ok(run)
  const operator = { ...actor, actor: { ...actor.actor, actorId: randomUUID() } }
  const step = await prisma.workflowStepRun.create({ data: { workflowRunId: run.id, sequence: 1,
    stepKey: 'read', title: 'Read', stepType: 'tool', status: 'blocked' } })
  assert.ok(await unblockWorkflowStepRun({ prisma, actorContext: operator, workflowStepRunId: step.id }))
  const job = await prisma.queueJob.findFirstOrThrow({
    where: { idempotencyKey: { startsWith: `workflow-run:step-unblock:${run.id}:` } } })
  assert.equal((job.payload as { actorContext: AuthorizedActionContext }).actorContext.actor.actorId,
    actor.actor.actorId)
  const foreignRun = await prisma.workflowRun.create({ data: { organizationId: org.id, installationId: other.id,
    startedByActorType: 'user', startedByActorId: actor.actor.actorId } })
  const foreignStep = await prisma.workflowStepRun.create({ data: { workflowRunId: foreignRun.id, sequence: 1,
    stepKey: 'read', title: 'Read', stepType: 'tool', status: 'pending' } })
  assert.equal(await skipWorkflowStepRun({ prisma, actorContext: operator, workflowStepRunId: foreignStep.id }), null)
})
