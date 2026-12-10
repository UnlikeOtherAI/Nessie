import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { claimRunExecution, runTriggerContributorsAreCurrent } from '@nessie/db'
import { randomUUID } from 'node:crypto'
import { createUoaHumanAdmission } from '@nessie/runtime'
import { startWorkflowRunForActor } from '@nessie/team-admin'
import { blockWorkflowStepRun, cancelWorkflowRun, unblockWorkflowStepRun } from '../../../api/src/services/workflow-run-controls.js'
import { retryWorkflowRun } from '../../../api/src/services/workflow-runs.js'
import { executeWorkflowRun } from '../../src/control/workflows.js'
import { dispatchNextMailboxMessage } from '../../src/control/mailbox.js'
import { realtime } from './mailbox-serialization-fixture.js'
import { allocateExecutionEnvironmentInstance, terminateExecutionEnvironmentInstance } from '../../src/control/execution.js'
import { reconcileAllocatedWorkflowStep } from '../../src/control/execution/workflow-continuation.js'
import { finishWorkflowStepRun } from '../../src/run/workflow-step-finish.js'
import { ensureWorkflowStepRuns, loadWorkflowGraph } from '../../src/run/workflows.js'
import { runDatabaseTest } from './support.js'
import { seedWorkflowInstallation, seedWorkflowRun, workflowLocalActor } from './workflow-local-fixture.js'

const fixture = async (t: TestContext, createSteps: (templateId: string) =>
  Array<{ id: string; input?: Record<string, unknown>; type: string }>) => {
  const prisma = new PrismaClient()
  const seed = await seedWorkflowInstallation(prisma)
  const template = await prisma.executionEnvironmentTemplate.create({ data: {
    organizationId: seed.organizationId, name: 'Disposable recovery fixture', mode: 'container', provider: 'docker',
    createdByActorType: 'user', createdByActorId: seed.userId, image: 'unused',
  } })
  const steps = createSteps(template.id)
  const run = await seedWorkflowRun(prisma, seed, { actorType: 'service', graph: { steps } })
  const actorContext = workflowLocalActor(seed)
  t.after(async () => {
    await prisma.$executeRaw`DELETE FROM queue_jobs WHERE payload->>'workflowRunId' = ${run.id}
      OR payload->'payload'->>'workflowRunId' = ${run.id}
      OR payload->>'instanceId' IN (SELECT id::text FROM execution_environment_instances WHERE workflow_run_id = ${run.id}::uuid)`
    await prisma.organization.delete({ where: { id: seed.organizationId } })
    await prisma.user.delete({ where: { id: seed.userId } })
    await prisma.$disconnect()
  })
  const execute = (client = prisma) => executeWorkflowRun({
    prisma: client, actorContext, workflowRunId: run.id, ledgerIdentity: null,
  })
  return { actorContext, execute, prisma, run, seed, steps }
}

const launch = (templateId: string) => ({ id: 'launch', type: 'environment_launch', input: { templateId } })
const transform = (id: string) => ({ id, type: 'transform', input: { expression: 'workflow.input' } })

runDatabaseTest('an agent task claims its own occurrence under the human workflow start', async t => {
  const prisma = new PrismaClient()
  const seed = await seedWorkflowInstallation(prisma)
  const thread = await prisma.thread.create({ data: { channelId: seed.channelId } })
  t.after(async () => {
    await prisma.$executeRaw`DELETE FROM queue_jobs WHERE payload->>'threadId' = ${thread.id}
      OR payload #>> '{actorContext,tenant,organizationId}' = ${seed.organizationId}
      OR payload->>'workflowRunId' IN (SELECT id::text FROM workflow_runs WHERE organization_id = ${seed.organizationId}::uuid)`
    await prisma.organization.delete({ where: { id: seed.organizationId } })
    await prisma.user.delete({ where: { id: seed.userId } })
    await prisma.$disconnect()
  })
  const agent = await prisma.agent.create({ data: { name: 'Workflow task', organizationId: seed.organizationId,
    projectId: seed.projectId, teamId: seed.teamId, bindings: { create: { channelId: seed.channelId } } } })
  const pages = process.env.NESSIE_NESTED_RESOURCE_EVIDENCE
    ? await (await import('../../test-harness/nested-resource-comparison.js')).prepareNestedPages(t, prisma, seed) : null
  await prisma.workflowInstallation.update({ where: { id: seed.installationId }, data: { pinnedGraphJson: { steps: [{
    id: 'brief', type: 'agent', input: { agentId: agent.id, channelId: seed.channelId, threadId: thread.id, body: pages?.assignment ?? 'Assigned work' },
  }] } } })
  const actorContext = workflowLocalActor(seed)
  const run = await startWorkflowRunForActor(prisma, actorContext, seed.installationId, {}, randomUUID())
  assert.ok(run?.triggerDeliveryId)
  const humanAuthorityAdmission = createUoaHumanAdmission(prisma, { uoaConfigured: false })
  const execute = (workflowRunId = run.id) => executeWorkflowRun({
    prisma, ledgerIdentity: null, workflowRunId, actorContext, humanAuthorityAdmission,
  })
  await execute()
  const mail = await prisma.agentMailboxMessage.findFirstOrThrow({ where: { workflowRunId: run.id } })
  assert.equal(await dispatchNextMailboxMessage(prisma, realtime, humanAuthorityAdmission, mail.id), true)
  const step = await prisma.workflowStepRun.findUniqueOrThrow({ where: { id: mail.workflowStepRunId! } })
  assert.ok(step.agentRunId)
  const [proof] = await prisma.$queryRaw<Array<{ root: string; parent: string; delivery: string; subject: string }>>`
    SELECT nested_lineage->>'rootDeliveryId' AS root, nested_lineage->>'parentDeliveryId' AS parent,
      nested_lineage->>'deliveryId' AS delivery, nested_lineage->>'responsibleSubject' AS subject
    FROM independent_run_admission_receipts WHERE run_id = ${step.agentRunId}::uuid`
  assert.ok(proof)
  assert.equal(proof.root, run.triggerDeliveryId)
  assert.equal(proof.parent, run.triggerDeliveryId)
  assert.notEqual(proof.delivery, proof.root)
  assert.equal(proof.subject, seed.userId)
  if (pages) {
    const { compareNestedPage } = await import('../../test-harness/nested-resource-comparison.js')
    await compareNestedPage(prisma, pages, step.agentRunId, '14.03')
  } else assert.equal((await claimRunExecution(prisma, step.agentRunId, randomUUID())).claimed, true)
  await execute()
  assert.equal(await prisma.agentMailboxMessage.count({ where: { workflowRunId: run.id } }), 1)
  // Earlier workers recorded the child in the mailbox kickoff and step output alone.
  await prisma.workflowStepRun.update({ where: { id: step.id }, data: { agentRunId: null, status: 'failed' } })
  await prisma.run.update({ where: { id: step.agentRunId }, data: { status: 'failed', finishedAt: new Date(), executorToken: null } })
  await prisma.workflowRun.update({ where: { id: run.id }, data: { status: 'failed', finishedAt: new Date() } })
  const retry = await retryWorkflowRun(prisma, actorContext, run.id)
  assert.ok(retry)
  await execute(retry.id)
  const nextMail = await prisma.agentMailboxMessage.findFirstOrThrow({ where: { workflowRunId: retry.id } })
  await dispatchNextMailboxMessage(prisma, realtime, humanAuthorityAdmission, nextMail.id)
  const nextStep = await prisma.workflowStepRun.findUniqueOrThrow({ where: { id: nextMail.workflowStepRunId! } })
  assert.ok(nextStep.agentRunId)
  assert.notEqual(nextStep.agentRunId, step.agentRunId)
  const [second] = await prisma.$queryRaw<Array<{ delivery: string }>>`SELECT nested_lineage->>'deliveryId' AS delivery
    FROM independent_run_admission_receipts WHERE run_id = ${nextStep.agentRunId}::uuid`
  assert.equal(second?.delivery, proof.delivery)
  await prisma.agentTriggerDelivery.update({ where: { id: run.triggerDeliveryId }, data: { status: 'failed' } })
  assert.equal(await runTriggerContributorsAreCurrent(prisma, step.agentRunId), false)
  assert.equal(await runTriggerContributorsAreCurrent(prisma, nextStep.agentRunId), false)
})

runDatabaseTest('cancel after selection and before allocation prevents child creation', async (t) => {
  const { prisma, actorContext, execute, run } = await fixture(t, id => [launch(id)])
  const racingClient = prisma.$extends({ query: { executionEnvironmentTemplate: {
    async findFirst({ args, query }) {
      const template = await query(args)
      const cancelled = await cancelWorkflowRun(prisma, actorContext, run.id)
      assert.equal(cancelled?.status, 'cancelled')
      return template
    },
  } } })
  await execute(racingClient as unknown as PrismaClient)
  assert.equal((await prisma.workflowRun.findUniqueOrThrow({ where: { id: run.id } })).status, 'cancelled')
  assert.equal(await prisma.executionEnvironmentInstance.count({ where: { workflowRunId: run.id } }), 0)
  assert.equal(await prisma.workflowStepRun.count({ where: { workflowRunId: run.id, status: 'skipped' } }), 1)
})

runDatabaseTest('an operator block preserves order until unblock and one terminal delivery', async (t) => {
  const { prisma, actorContext, execute, run, steps } = await fixture(t, () => [transform('first'), transform('second')])
  await ensureWorkflowStepRuns(prisma, { steps, workflowRunId: run.id })
  const first = await prisma.workflowStepRun.findFirstOrThrow({ where: { workflowRunId: run.id, sequence: 0 } })
  const action = { actorContext, prisma, workflowStepRunId: first.id }
  await blockWorkflowStepRun(action)
  await execute()
  const readStatuses = async () => (await prisma.workflowStepRun.findMany({
    where: { workflowRunId: run.id }, orderBy: { sequence: 'asc' },
  })).map(step => step.status)
  assert.deepEqual(await readStatuses(), ['blocked', 'pending'])
  assert.equal((await prisma.workflowRun.findUniqueOrThrow({ where: { id: run.id } })).status, 'running')
  await unblockWorkflowStepRun(action)
  await execute()
  await execute()
  assert.deepEqual(await readStatuses(), ['completed', 'completed'])
  assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: {
    endsWith: `workflow-run-event:${run.id}:completed`,
  } } }), 1)
})

runDatabaseTest('ready allocation redelivery resumes its step once and stale expiry cannot reverse it', async (t) => {
  const { prisma, execute, run } = await fixture(t, id => [launch(id), transform('next')])
  await execute()
  const instance = await prisma.executionEnvironmentInstance.findFirstOrThrow({ where: { workflowRunId: run.id } })
  const stepRunId = instance.workflowStepRunId!
  const workflow = await loadWorkflowGraph(prisma, run.id)
  assert.ok(workflow)
  // A reaper read a candidate, then the owner renewed before the reaper acquired the row.
  await prisma.workflowStepRun.update({ where: { id: stepRunId },
    data: { leaseExpiresAt: new Date(Date.now() + 60_000) } })
  const stale = () => finishWorkflowStepRun(prisma, workflow, {
    expiredBy: 'lease', stepRunId, success: false, workflowRunId: run.id,
  })
  assert.equal((await stale()).applied, false)
  // An older worker committed the provider receipt and stopped before resuming the parent.
  await prisma.executionEnvironmentInstance.update({ where: { id: instance.id }, data: {
    providerInstanceRef: 'fixture-only', status: 'ready',
  } })
  const replay = () => allocateExecutionEnvironmentInstance(prisma, {
    instanceId: instance.id, commandRunner: async () => { throw new Error('settled resource was reprovisioned') },
  })
  await replay()
  assert.equal((await stale()).applied, false)
  await replay()
  assert.equal((await prisma.workflowStepRun.findUniqueOrThrow({ where: { id: stepRunId } })).status, 'completed')
  assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: `workflow-run:continue:${run.id}:${stepRunId}` } }), 1)
  await execute()
  assert.equal((await prisma.workflowRun.findUniqueOrThrow({ where: { id: run.id } })).status, 'completed')
})

runDatabaseTest('terminal failure, trigger, push and origin card all survive the same commit', async (t) => {
  const { prisma, run, seed, steps } = await fixture(t, () => [transform('last')])
  const thread = await prisma.thread.create({ data: { channelId: seed.channelId } })
  await prisma.workflowRun.update({ where: { id: run.id }, data: { status: 'running',
    originChannelId: seed.channelId, originThreadId: thread.id } })
  await ensureWorkflowStepRuns(prisma, { steps, workflowRunId: run.id })
  const step = await prisma.workflowStepRun.findFirstOrThrow({ where: { workflowRunId: run.id } })
  const graph = await loadWorkflowGraph(prisma, run.id)
  assert.ok(graph)
  const failure = { stepRunId: step.id, success: false, summary: 'Fixture failure', workflowRunId: run.id }
  const delivery = async () => Promise.all([
    prisma.queueJob.count({ where: { idempotencyKey: { endsWith: `workflow-run-event:${run.id}:failed` } } }),
    prisma.queueJob.count({ where: { idempotencyKey: `workflow-run-failure:${run.id}` } }),
    prisma.message.count({ where: { threadId: thread.id, metadata: { path: ['workflowRun', 'workflowRunId'], equals: run.id } } }),
  ])
  await assert.rejects(prisma.$transaction(async tx => {
    assert.equal((await finishWorkflowStepRun(tx, graph, failure)).applied, true)
    throw new Error('Connection lost before commit')
  }), /before commit/)
  assert.deepEqual(await delivery(), [0, 0, 0])
  assert.equal((await prisma.workflowRun.findUniqueOrThrow({ where: { id: run.id } })).status, 'running')
  assert.equal((await finishWorkflowStepRun(prisma, graph, failure)).applied, true)
  assert.equal((await finishWorkflowStepRun(prisma, graph, failure)).applied, false)
  assert.deepEqual(await delivery(), [1, 1, 1])
})

runDatabaseTest('a stale allocator preserves the winning ready receipt after termination commits', async (t) => {
  process.env.NESSIE_MODE = 'local'
  const { prisma, execute, run, seed } = await fixture(t, id => [launch(id), transform('next')])
  await execute()
  const instance = await prisma.executionEnvironmentInstance.findFirstOrThrow({ where: { workflowRunId: run.id } })
  const prefix = run.id
  await prisma.executionRunner.create({ data: {
    label: prefix + '-docker', organizationId: seed.organizationId, provider: 'docker', heartbeatAt: new Date(),
  } })
  // Only the eager receipt read is interrupted. The resource and its delivery
  // job must already have committed together when the process reaches it.
  const interrupted = prisma.$extends({ query: { queueJob: {
    async findUnique({ args, query }) {
      if (args.where.idempotencyKey === 'workflow-environment-settle:' + instance.id) throw new Error('Worker stopped')
      return query(args)
    },
  } } })
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const stale = allocateExecutionEnvironmentInstance(prisma, {
    instanceId: instance.id, runnerLabelPrefix: prefix,
    commandRunner: async (_command, args) => {
      if (args[0] === 'run') {
        entered.resolve()
        await release.promise
        return { stdout: 'synthetic-container', stderr: '' }
      }
      return { stdout: args[0] === 'inspect' ? '{"Running":true}' : '', stderr: '' }
    },
  })
  t.after(async () => { release.resolve(); await stale.catch(() => undefined) })
  await Promise.race([entered.promise, stale.then(() => { throw new Error('First worker never reached the provider') })])
  await prisma.executionLease.updateMany({ where: { instanceId: instance.id }, data: { expiresAt: new Date(0) } })
  const commands: string[] = []
  await assert.rejects(allocateExecutionEnvironmentInstance(interrupted as unknown as PrismaClient, {
    instanceId: instance.id, runnerLabelPrefix: prefix,
    commandRunner: async (_command, args) => {
      commands.push(args[0]!)
      return { stdout: args[0] === 'run' ? 'synthetic-container' : '{"Running":true,"Status":"running"}', stderr: '' }
    },
  }), /Worker stopped/)
  assert.deepEqual(commands, ['run', 'inspect'])
  const stepId = instance.workflowStepRunId!
  assert.equal((await prisma.workflowStepRun.findUniqueOrThrow({ where: { id: stepId } })).status, 'running')
  const receipt = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: 'workflow-environment-settle:' + instance.id } })
  assert.equal(receipt.topic, 'workflow.environment.settle')
  await assert.rejects(terminateExecutionEnvironmentInstance(interrupted as unknown as PrismaClient, instance.id, {
    commandRunner: async () => ({ stdout: '', stderr: '' }),
  }), /Worker stopped/)
  assert.equal((await prisma.executionEnvironmentInstance.findUniqueOrThrow({ where: { id: instance.id } })).status, 'terminated')
  release.resolve()
  assert.equal(await stale, false)
  const step = await prisma.workflowStepRun.findUniqueOrThrow({ where: { id: stepId } })
  assert.equal(step.status, 'completed')
  assert.equal((step.output as { status: string }).status, 'ready')
  await reconcileAllocatedWorkflowStep(prisma, instance.id)
  await reconcileAllocatedWorkflowStep(prisma, instance.id)
  assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: `workflow-run:continue:${run.id}:${stepId}` } }), 1)
  await execute()
  assert.equal((await prisma.workflowRun.findUniqueOrThrow({ where: { id: run.id } })).status, 'completed')
})

runDatabaseTest('finishing an earlier step leaves a blocked final step available to unblock', async (t) => {
  const { actorContext, execute, prisma, run } = await fixture(t, id => [launch(id), transform('last')])
  await execute()
  const last = await prisma.workflowStepRun.findFirstOrThrow({ where: { workflowRunId: run.id, sequence: 1 } })
  const action = { actorContext, prisma, workflowStepRunId: last.id }
  await blockWorkflowStepRun(action)
  const environment = await prisma.executionEnvironmentInstance.findFirstOrThrow({ where: { workflowRunId: run.id } })
  await prisma.executionEnvironmentInstance.update({ where: { id: environment.id }, data: { status: 'ready' } })
  await reconcileAllocatedWorkflowStep(prisma, environment.id)
  await execute()
  assert.equal((await prisma.workflowRun.findUniqueOrThrow({ where: { id: run.id } })).status, 'running')
  assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: { endsWith: run.id + ':completed' } } }), 0)
  await unblockWorkflowStepRun(action)
  await execute()
  assert.equal((await prisma.workflowRun.findUniqueOrThrow({ where: { id: run.id } })).status, 'completed')
})
