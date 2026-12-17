import { Prisma } from '@prisma/client'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { registerTriggerReadRoutes } from '../src/routes/trigger-reads.js'
import { registerWorkflowInstallationRoutes } from '../src/routes/workflows/installations.js'
import { registerWorkflowRunRoutes } from '../src/routes/workflows/runs.js'
import type { RouteDeps } from '../src/routes/types.js'
import { discloseWorkflowRunTriggerRefs } from '../src/services/manual-start-visibility.js'
import { listTriggerIndex } from '../src/services/trigger-index.js'
import { agentTriggerTools } from '../src/mcp/tools/agent-triggers.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { listWorkflowInstallationTriggers } from '../src/services/trigger-crud.js'
import { retryWorkflowRun } from '../src/services/workflow-runs.js'
import { sweepWorkflowExecutionIdentityFailures } from '../src/services/workflow-execution-recovery.js'
import { loadWorkflowAdmissionActorContext, startWorkflowRunForActor } from '@nessie/team-admin'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { seedWorkflowAudit } from './support/workflow-audit-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('MCP trigger lookup and index keep scheduled workflow alerts inside the selected team', async t => {
  const { prisma, actor, installation, sibling } = await seedWorkflowAudit(t)
  const row = await prisma.agentTrigger.create({ data: { workflowInstallationId: installation.id,
    type: 'interval', status: 'error', enabled: false, healthReason: 'consecutive_failures',
    consecutiveFailures: 3, lastScheduledFailure: 'workflow_run_failed' } })
  const lookup = agentTriggerTools().find(tool => tool.name === 'nessie_trigger_get')!
  const list = agentTriggerTools().find(tool => tool.name === 'nessie_trigger_list')!
  const context = (actorContext: AuthorizedActionContext) => ({ prisma, actorContext,
    scopes: ['agents_read'], agents: { triggers: { prisma,
      resolveAgentTriggerHolder: async () => ({ authorUserId: null }),
    } } } as unknown as McpToolContext)
  const own = await lookup.run(context(actor), { triggerId: row.id }) as {
    trigger: { id: string; scheduledFailures: { count: number } }
  }
  assert.equal(own.trigger.id, row.id)
  assert.equal(own.trigger.scheduledFailures.count, 3)
  const other = { ...actor, tenant: { ...actor.tenant, teamId: sibling.id } }
  assert.deepEqual(await lookup.run(context(other), { triggerId: row.id }), { code: 'NOT_FOUND', error: 'Trigger not found' })
  const page = async (actorContext: AuthorizedActionContext) => (await list.run(context(actorContext), {}) as {
    triggers: { id: string }[]
  }).triggers.map(trigger => trigger.id)
  assert.ok((await page(actor)).includes(row.id))
  assert.ok(!(await page(other)).includes(row.id))
  const member = { ...actor, actor: { ...actor.actor, roles: ['member'] } }
  const forbidden = { code: 'FORBIDDEN', error: 'Owner or admin access required' }
  assert.deepEqual(await lookup.run(context(member), { triggerId: row.id }), forbidden)
  assert.deepEqual(await list.run(context(member), {}), forbidden)
  const agentId = randomUUID()
  assert.deepEqual(await lookup.run(context(member), { triggerId: row.id, agentId }), forbidden)
  assert.deepEqual(await list.run(context(member), { agentId }), forbidden)
})

dbTest('HTTP workflow starts and retries stamp human receipts despite contextual references', async (t) => {
  const { prisma, actor, team, installation, org, extraUserIds } = await seedWorkflowAudit(t)
  const channel = await prisma.channel.create({ data: {
    organizationId: org.id, teamId: team.id, projectId: team.projectId, label: 'Origin', slug: randomUUID(),
  } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const agent = await prisma.agent.create({ data: { organizationId: org.id, name: 'Parent fixture' } })
  const parent = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id, status: 'completed' } })
  const plan = await prisma.plan.create({ data: {
    organizationId: org.id, teamId: team.id, runId: parent.id, goal: 'Reference only',
    createdByActorId: actor.actor.actorId, createdByActorType: 'user',
  } })
  const step = await prisma.planStep.create({ data: {
    planId: plan.id, type: 'workflow', sequence: 1, title: 'Reference only',
  } })
  try {
    const trigger = await prisma.agentTrigger.create({
      data: { workflowInstallationId: installation.id, type: 'webhook' },
    })
    const delivery = await prisma.agentTriggerDelivery.create({
      data: { triggerId: trigger.id, source: 'webhook', status: 'delivered' },
    })
    const references = {
      parentRunId: parent.id, planId: plan.id, planStepId: step.id,
      triggerId: trigger.id, triggerDeliveryId: delivery.id,
    }
    const app = Fastify()
    t.after(() => app.close())
    let caller = actor
    const deps = { prisma, requireActorContext: () => caller } as unknown as RouteDeps
    registerWorkflowInstallationRoutes(app, deps)
    registerWorkflowRunRoutes(app, deps)

    const start = await app.inject({
      method: 'POST', url: `/api/v1/workflows/workflow-installations/${installation.id}/run`, payload: references,
    })
    assert.equal(start.statusCode, 202, start.body)
    const manual = await prisma.workflowRun.findUniqueOrThrow({
      where: { id: start.json().data.id }, include: { triggerDelivery: true },
    })
    assert.equal(manual.parentRunId, null)
    assert.equal(manual.planId, null)
    assert.equal(manual.planStepId, null)
    assert.notEqual(manual.triggerId, trigger.id)
    assert.equal(manual.triggerDelivery?.source, 'explicit_human_start')
    assert.deepEqual(manual.triggerDelivery?.payload, {
      kind: 'workflow_start', subjectId: installation.id, actorId: actor.actor.actorId,
      organizationId: org.id, teamId: team.id, requestedReferences: references,
    })
    assert.deepEqual(manual.executionActorContext, actor)
    await prisma.workflowRun.update({ where: { id: manual.id }, data: { status: 'failed' } })

    const trusted = await startWorkflowRunForActor(prisma, actor, installation.id, references)
    assert.ok(trusted)
    assert.equal(trusted.triggerDeliveryId, delivery.id)
    assert.equal(trusted.parentRunId, parent.id)
    assert.equal(trusted.planStepId, step.id)
    await prisma.workflowRun.update({ where: { id: trusted.id }, data: { status: 'failed' } })

    const retryingUser = await prisma.user.create({ data: {
      email: `${randomUUID()}@test.local`, displayName: 'Retry administrator',
    } })
    extraUserIds.push(retryingUser.id)
    await prisma.organizationMember.create({ data: {
      organizationId: org.id, userId: retryingUser.id, role: 'admin',
    } })
    caller = { ...actor, actor: { actorId: retryingUser.id, actorType: 'user', roles: ['admin'] } }
    const retry = await app.inject({ method: 'POST', url: `/api/v1/workflows/workflow-runs/${trusted.id}/retry`, payload: {} })
    assert.equal(retry.statusCode, 202, retry.body)
    const retried = await prisma.workflowRun.findUniqueOrThrow({
      where: { id: retry.json().data.id }, include: { triggerDelivery: true },
    })
    assert.equal(retried.retriedFromWorkflowRunId, trusted.id)
    assert.notEqual(retried.triggerId, trigger.id)
    assert.equal(retried.parentRunId, null)
    assert.equal(retried.planId, null)
    assert.equal(retried.planStepId, null)
    assert.deepEqual(retried.triggerDelivery?.payload, {
      kind: 'workflow_retry', subjectId: trusted.id, actorId: retryingUser.id, organizationId: org.id, teamId: team.id,
    })
    assert.deepEqual(retried.executionActorContext, actor)
    assert.deepEqual(retried.admissionActorContext, caller)
  } finally {
    await prisma.planStep.delete({ where: { id: step.id } })
  }
})

dbTest('concurrent explicit workflow starts and retries each consume one delivery', async (t) => {
  const { prisma, actor, installation } = await seedWorkflowAudit(t)
  const actionKey = randomUUID()
  const start = () => startWorkflowRunForActor(prisma, actor, installation.id, {}, actionKey)
  const [original, startReplay] = await Promise.all([start(), start()])
  assert.ok(original?.triggerDeliveryId)
  assert.equal(startReplay?.id, original.id)

  await prisma.workflowRun.update({ where: { id: original.id }, data: { status: 'failed' } })
  const retry = () => retryWorkflowRun(prisma, actor, original.id, { manualActionKey: actionKey })
  const [retried, retryReplay] = await Promise.all([retry(), retry()])
  assert.ok(retried?.triggerDeliveryId)
  assert.equal(retryReplay?.id, retried.id)
  assert.notEqual(retried.triggerDeliveryId, original.triggerDeliveryId)
  const receipt = await prisma.agentTriggerDelivery.findUniqueOrThrow({
    where: { id: retried.triggerDeliveryId }, include: { trigger: true },
  })
  assert.equal(receipt.source, 'explicit_human_start')
  assert.equal(receipt.status, 'delivered')
  assert.equal(receipt.trigger.enabled, false)
  assert.equal(receipt.trigger.status, 'paused')
  assert.equal(receipt.trigger.personalInferenceAuthorization, null)
})

dbTest('manual start receipts belong to the initiating user in the selected team', async (t) => {
  const { prisma, actor, installation, sibling } = await seedWorkflowAudit(t)
  const run = await startWorkflowRunForActor(prisma, actor, installation.id, {}, randomUUID())
  assert.ok(run?.triggerId && run.triggerDeliveryId)
  const triggerId = run.triggerId
  const otherAdmin: AuthorizedActionContext = {
    ...actor, actor: { actorType: 'user', actorId: randomUUID(), roles: ['admin'] },
  }
  const switched = { ...actor, tenant: { ...actor.tenant, teamId: sibling.id } }
  const app = Fastify()
  t.after(() => app.close())
  let requestActor = actor
  registerTriggerReadRoutes(app, {
    prisma,
    requireActorContext: () => requestActor,
    isTriggerAccessibleToActor: async () => true,
  } as Pick<RouteDeps, 'prisma' | 'requireActorContext' | 'isTriggerAccessibleToActor'> as RouteDeps)
  const triggerUrl = `/api/v1/workflows/triggers/${triggerId}`
  const historyUrl = `${triggerUrl}/history`
  const index = (viewer: AuthorizedActionContext, teamId: string) => listTriggerIndex(prisma, {
    organizationId: viewer.tenant.organizationId,
    userId: viewer.actor.actorId,
    teamId,
  }, { type: 'manual' })

  const detail = await app.inject(triggerUrl)
  assert.equal(detail.statusCode, 200)
  assert.equal(detail.json().data.privateManualStart, true)
  const history = await app.inject(historyUrl)
  assert.equal(history.statusCode, 200)
  assert.equal(history.json().meta.total, 1)
  assert.equal(history.json().data[0].id, run.triggerDeliveryId)
  assert.deepEqual((await index(actor, installation.teamId!)).data.map(row => row.id), [triggerId])
  const [ownRun] = await discloseWorkflowRunTriggerRefs(prisma, actor, [run])
  assert.equal(ownRun?.triggerId, triggerId)
  assert.deepEqual(await listWorkflowInstallationTriggers(prisma, installation.id), [])
  const paused = await listTriggerIndex(prisma, {
    organizationId: actor.tenant.organizationId, userId: actor.actor.actorId, teamId: installation.teamId!,
  }, { status: 'paused' })
  assert.equal(paused.meta.total, 0)

  for (const [viewer, teamId] of [[otherAdmin, installation.teamId!], [switched, sibling.id]] as const) {
    requestActor = viewer
    assert.equal((await app.inject(triggerUrl)).statusCode, 404)
    assert.equal((await app.inject(historyUrl)).statusCode, 404)
    const page = await index(viewer, teamId)
    assert.deepEqual(page.data, [])
    assert.equal(page.meta.total, 0)
    const [redacted] = await discloseWorkflowRunTriggerRefs(prisma, viewer, [run])
    assert.equal(redacted?.triggerId, undefined)
    assert.equal(redacted?.triggerDeliveryId, undefined)
  }
})

for (const condition of ['allowed', 'sibling-team', 'removed', 'overwritten-proof'] as const) {
  dbTest(`historical retry requester admission: ${condition}`, async (t) => {
    const fixture = await seedWorkflowAudit(t)
    const { prisma, actor, installation, sibling, extraUserIds } = fixture
    const requester = await prisma.user.create({ data: {
      email: `${randomUUID()}@test.local`, displayName: 'Retry administrator',
    } })
    extraUserIds.push(requester.id)
    await prisma.organizationMember.create({ data: {
      organizationId: actor.tenant.organizationId, userId: requester.id, role: 'admin',
    } })
    const requestContext: AuthorizedActionContext = { ...actor,
      actor: { ...actor.actor, actorId: requester.id, roles: ['admin'] },
      actionContext: { requestId: randomUUID() },
    }
    const original = await startWorkflowRunForActor(prisma, actor, installation.id, {}, randomUUID())
    assert.ok(original)
    await prisma.workflowRun.update({ where: { id: original.id }, data: { status: 'failed' } })
    const retried = await retryWorkflowRun(prisma, requestContext, original.id, { manualActionKey: randomUUID() })
    assert.ok(retried)
    const historicalRequest = condition === 'sibling-team'
      ? { ...requestContext, tenant: { ...requestContext.tenant, teamId: sibling.id } } : requestContext
    // The old worker failed this fresh retry before creating any step rows.
    await prisma.workflowRun.update({ where: { id: retried.id }, data: {
      status: 'failed', summary: 'Workflow execution actor does not match its durable origin.',
      admissionActorContext: condition === 'overwritten-proof' ? Prisma.DbNull : historicalRequest,
      finishedAt: new Date(),
    } })
    await prisma.queueJob.update({ where: { idempotencyKey: `workflow-run:start:${retried.id}` }, data: {
      status: 'done', payload: { workflowRunId: retried.id,
        actorContext: condition === 'overwritten-proof' ? actor : historicalRequest },
    } })
    if (condition === 'removed') await prisma.organizationMember.deleteMany({ where: {
      organizationId: actor.tenant.organizationId, userId: requester.id,
    } })
    await sweepWorkflowExecutionIdentityFailures(prisma)
    await sweepWorkflowExecutionIdentityFailures(prisma)
    const recovered = await prisma.workflowRun.findMany({ where: { retriedFromWorkflowRunId: retried.id } })
    assert.equal(recovered.length, condition === 'allowed' ? 1 : 0)
    if (condition === 'allowed') {
      assert.equal(recovered[0]!.startedByActorId, actor.actor.actorId)
      assert.equal(recovered[0]!.triggerId, retried.triggerId)
      assert.equal(recovered[0]!.triggerDeliveryId, retried.triggerDeliveryId)
      assert.equal((await loadWorkflowAdmissionActorContext(prisma, recovered[0]!.id)).actor.actorId, requester.id)
      assert.deepEqual(recovered[0]!.graphSnapshot,
        (await prisma.workflowRun.findUniqueOrThrow({ where: { id: retried.id } })).graphSnapshot)
      const job = await prisma.queueJob.findUniqueOrThrow({
        where: { idempotencyKey: `workflow-run:start:${recovered[0]!.id}` },
      })
      assert.equal((job.payload as { actorContext: AuthorizedActionContext }).actorContext.actor.actorId,
        actor.actor.actorId)
    } else {
      assert.equal((await prisma.workflowRun.findUniqueOrThrow({ where: { id: retried.id } })).status, 'failed')
    }
  })
}
