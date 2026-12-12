import { seedConsumedChatIngress } from '../../../packages/db/test/chat-launch-fixture.js'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { MockScenario } from '@nessie/mock-llm'
import { AuthorizedActionContextSchema, OrchestrateDecideJobPayloadSchema, RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { assertGlobalQueuesQuiet, runDatabaseTest } from './support.js'

process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'mock-token'
process.env['OPENAI_API_KEY'] = 'mock-token'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

// Scripted inference makes decisions; the real run handler, catalog, tool
// policy, builtin dispatcher, services, persistence and realtime still execute.
runDatabaseTest('designer creates then edits and schedules in its public dashboard chat', async () => {
  const { createMockLlmServer, parseScenario } = await import('@nessie/mock-llm')
  let scenario: MockScenario = parseScenario({ name: 'idle', turns: [{ text: 'Ready.' }] })
  const server = await createMockLlmServer({ scenario, mainScenarioResolver: () => scenario })
  process.env['NESSIE_MODEL_BASE_URL'] = `${server.url}/v1`
  const { seedScope, seedRun, cleanupScope, startMockPipeline } = await import('../../test-harness/pipeline.js')
  const { executeRunJob } = await import('../../src/run/execute.js')
  const { executeOrchestrateDecideJob } = await import('../../src/run/orchestrate.js')
  const { ensureGlobalAgentBootstrap, DASHBOARD_DESIGNER_BLUEPRINT } = await import('@nessie/team-admin')
  const { assertTriggerRunAdmission } = await import('../../src/control/trigger-run-admission.js')
  const { queueTriggerRun } = await import('../../src/control/trigger-run.js')
  const pipeline = await startMockPipeline({ workers: 0 })
  const { prisma } = pipeline
  const scope = await seedScope(prisma, 'dashboard-designer-run')
  const runIds: string[] = []
  let conversationThreadId: string | null = null
  const liveFrames: unknown[] = []
  const publish = pipeline.deps.realtimeTransport.publishWs.bind(pipeline.deps.realtimeTransport)
  pipeline.deps.realtimeTransport.publishWs = async (scopes, frame) => {
    if (frame.event === 'dashboard.updated') liveFrames.push(frame.data)
    return publish(scopes, frame)
  }
  try {
    await assertGlobalQueuesQuiet(prisma)
    // The person's home with the designer in their team.
    const home = await ensureGlobalAgentBootstrap(prisma, {
      blueprint: DASHBOARD_DESIGNER_BLUEPRINT, organizationId: scope.organizationId,
      teamId: scope.teamId, userId: scope.userId,
    })
    const designerId = home.agentId
    scope.agentId = designerId
    scope.channelId = home.channelId
    const call = (toolName: string, args: Record<string, unknown>, key: string) => ({
      toolCalls: [{ toolName, arguments: args, toolCallId: key }],
    })
    const execute = async (instructions: string, operations: Array<ReturnType<typeof call>>) => {
      const prepare = async () => {
        if (!conversationThreadId) return seedRun(prisma, scope, instructions)
        const message = await prisma.message.create({ data: {
          threadId: conversationThreadId, userId: scope.userId, role: 'user', content: instructions,
        } })
        // Same human actor the message route enqueues, without synthesizing a
        // private principal or relying on a DM-only effective-user override.
        const actorContext = AuthorizedActionContextSchema.parse({
          actor: { actorId: scope.userId, actorType: 'user', roles: ['owner'] },
          tenant: { organizationId: scope.organizationId, projectId: scope.projectId, teamId: scope.teamId },
          actionContext: { requestId: randomUUID() },
        })
        const ingress = await seedConsumedChatIngress(prisma, {
          actorContext, agentId: designerId, channelId: scope.channelId,
          threadId: conversationThreadId, messageId: message.id,
        })
        await executeOrchestrateDecideJob(pipeline.deps, OrchestrateDecideJobPayloadSchema.parse({
          actorContext, channelId: scope.channelId, threadId: conversationThreadId, messageId: message.id,
          content: instructions, role: 'user', channelAgents: [{
            id: designerId, name: 'Dashboard Designer', role: 'assistant', systemPrompt: null,
          }],
        }))
        await prisma.queueJob.delete({ where: { id: ingress.id } })
        const run = await prisma.run.findFirstOrThrow({ where: { triggerMessageId: message.id, agentId: designerId } })
        const queued = await prisma.queueJob.findFirstOrThrow({
          where: { topic: 'run.execute', payload: { path: ['runId'], equals: run.id } },
        })
        const payload = RunExecuteJobPayloadSchema.parse(queued.payload)
        assert.equal(payload.actorContext.actor.actorId, scope.userId)
        assert.equal(payload.actorContext.actor.actorType, 'user')
        return { payload, runId: run.id, threadId: run.threadId, messageId: message.id }
      }
      const seeded = await prepare()
      runIds.push(seeded.runId)
      await prisma.run.update({ where: { id: seeded.runId }, data: { triggerMessageId: seeded.messageId } })
      scenario = parseScenario({ name: seeded.runId, turns: [
        call('tool_catalog', { action: 'load', operationIds: operations.map((operation) =>
          operation.toolCalls[0]!.toolName) }, 'catalog'),
        ...operations, ...Array.from({ length: 8 }, () => ({ text: 'Hotovo, změny jsou na dashboardu.' })),
      ] })
      await executeRunJob(pipeline.deps, seeded.payload, { attempt: 1, maxAttempts: 3 })
      const run = await prisma.run.findUniqueOrThrow({ where: { id: seeded.runId } })
      assert.equal(run.status, 'completed', 'designer run did not complete')
      const tools = await prisma.toolCall.findMany({ where: { runId: seeded.runId } })
      for (const operation of operations) {
        const record = tools.find((tool) => tool.toolName === operation.toolCalls[0]!.toolName)
        assert(record, `operation ${operation.toolCalls[0]!.toolName} was never dispatched`)
        assert.equal(record.success, true, record.outputPreview ?? 'tool failed')
        if (record.toolName === 'dashboard_create') {
          assert.match(record.outputPreview ?? '', /Created dashboard/, 'creation must persist, not return a refusal')
        }
      }
      return seeded
    }
    const secondary = await prisma.project.create({ data: {
      organizationId: scope.organizationId, teamId: scope.teamId, name: 'Another project in the selected team',
    } })
    await prisma.projectMember.create({ data: {
      projectId: secondary.id, userId: scope.userId, role: 'owner',
    } })
    await execute('Udělej prosím novej dashboard pro tenhle projekt, dík.', [call('dashboard_create', {
      projectId: secondary.id, title: 'Untitled dashboard',
    }, 'create')])
    const dashboard = await prisma.dashboard.findFirstOrThrow({ where: { organizationId: scope.organizationId } })
    const channel = await prisma.channel.findUniqueOrThrow({ where: { dashboardId: dashboard.id } })
    assert.equal(channel.visibility, 'public')
    scope.channelId = channel.id
    scope.projectId = secondary.id
    conversationThreadId = (await prisma.thread.findFirstOrThrow({
      where: { channelId: channel.id, agentId: designerId },
    })).id
    const delivered = await prisma.task.create({ data: {
      organizationId: scope.organizationId, projectId: secondary.id, title: 'Delivered ticket', status: 'done',
    } })
    const edited = await execute('Actualiza el resumen y revísalo cada lunes.', [
      call('dashboard_read', { dashboardId: dashboard.id }, 'read'),
      call('dashboard_ticket_data', { limit: 100 }, 'tickets'),
      call('dashboard_delta_apply', { dashboardId: dashboard.id, baseRevision: dashboard.revision,
        operations: [{ type: 'set_metadata', title: 'Delivery overview' }, { type: 'set_presentation', presentation: {
          style: 'executive', filters: [], attributions: [],
          insights: [{ id: '00000000-0000-4000-8000-000000000001', text: 'Delivery overview', tone: 'info' }],
        } }] }, 'delta'),
      call('schedule_task', { instructions: 'Revisa los tickets y actualiza este dashboard.',
        schedule: { kind: 'recurring', cron: '0 9 * * 1', timezone: 'Europe/Madrid' } }, 'weekly'),
    ])
    const dataCall = await prisma.toolCall.findFirstOrThrow({
      where: { runId: edited.runId, toolName: 'dashboard_ticket_data' },
    })
    assert(dataCall.outputPreview?.includes(delivered.id), 'real ticket rows must reach the designer tool response')
    const deltaCall = await prisma.toolCall.findFirstOrThrow({
      where: { runId: edited.runId, toolName: 'dashboard_delta_apply' },
    })
    assert.match(deltaCall.outputPreview ?? '', /The change is visible live\.\nDesign check: no findings\.$/,
      'a dashboard change must end with its design check in the run the model reads')
    const delta = await prisma.dashboardDelta.findFirstOrThrow({ where: { dashboardId: dashboard.id } })
    assert.equal(delta.runId, edited.runId)
    assert.equal(delta.revision, dashboard.revision + 1)
    assert.deepEqual((delta.operations as { type: string; title?: string }[])[0], {
      type: 'set_metadata', title: 'Delivery overview',
    })
    assert.equal((await prisma.dashboard.findUniqueOrThrow({ where: { id: dashboard.id } })).title, 'Delivery overview')
    assert.equal((await prisma.channel.findUniqueOrThrow({ where: { id: channel.id } })).label, 'Delivery overview')
    assert.equal((await prisma.thread.findUniqueOrThrow({ where: { id: edited.threadId } })).title, 'Delivery overview')
    assert.equal(await prisma.dashboard.count({ where: { organizationId: scope.organizationId } }), 1)
    assert(liveFrames.some((frame) => JSON.stringify(frame).includes(dashboard.id)),
      'production delta dispatch must publish its live dashboard revision')
    const trigger = await prisma.agentTrigger.findFirstOrThrow({
      where: { agentId: designerId, targetChannelId: channel.id }, include: { agent: true },
    })
    assert.equal(trigger.targetThreadId, edited.threadId)
    assert.equal((trigger.config as { createdByUserId?: string }).createdByUserId, scope.userId)
    const admission = await assertTriggerRunAdmission(prisma, { ...trigger,
      targetChannelId: channel.id, targetThreadId: edited.threadId, triggerType: trigger.type })
    assert.equal(admission.executionOrigin.userId, scope.userId)
    assert.equal(admission.executionOrigin.teamId, scope.teamId)
    const fire = (key: string) => queueTriggerRun(prisma, {
      admissionPolicy: 'scheduled_fail_closed', dedupeKey: key,
      payload: { scheduledFor: new Date().toISOString() }, source: 'scheduler',
      trigger: { ...trigger, targetChannelId: channel.id, targetThreadId: edited.threadId },
    })
    await fire('dashboard-weekly-live')
    const scheduledRun = await prisma.run.findFirstOrThrow({ where: { triggerId: trigger.id } })
    runIds.push(scheduledRun.id)
    const job = await prisma.queueJob.findFirstOrThrow({
      where: { topic: 'run.execute', payload: { path: ['runId'], equals: scheduledRun.id } },
    })
    const payload = RunExecuteJobPayloadSchema.parse(job.payload)
    assert.equal(payload.actorContext.actionContext.effectiveUserId, scope.userId)
    assert.equal(payload.actorContext.tenant.teamId, scope.teamId)
    const previous = await prisma.message.count({ where: { threadId: edited.threadId, role: 'assistant' } })
    scenario = parseScenario({ name: 'weekly', turns: [
      ...Array.from({ length: previous }, () => ({ text: 'Unused prior turn.' })),
      call('tool_catalog', { action: 'load', operationIds: ['dashboard_delta_apply'] }, 'weekly-catalog'),
      call('dashboard_delta_apply', { dashboardId: dashboard.id, baseRevision: delta.revision,
        operations: [{ type: 'set_presentation', presentation: {
          style: 'standard', filters: [], insights: [], attributions: [],
        } }] }, 'weekly-delta'),
      ...Array.from({ length: 8 }, () => ({ text: 'Resumen actualizado.' })),
    ] })
    await executeRunJob(pipeline.deps, payload, { attempt: 1, maxAttempts: 3 })
    const completed = await prisma.run.findUniqueOrThrow({ where: { id: scheduledRun.id } })
    assert.equal(completed.status, 'completed')
    const refreshed = await prisma.dashboard.findUniqueOrThrow({ where: { id: dashboard.id } })
    assert.equal(refreshed.revision, delta.revision + 1)
    // Stale channel membership must not preserve unattended authority.
    await prisma.teamMember.deleteMany({ where: { teamId: scope.teamId, userId: scope.userId } })
    await assert.rejects(() => assertTriggerRunAdmission(prisma, { ...trigger,
      targetChannelId: channel.id, targetThreadId: edited.threadId, triggerType: trigger.type }))
    assert.equal(await prisma.channelMember.count({ where: { channelId: channel.id, userId: scope.userId } }), 1)
    await assert.rejects(() => fire('dashboard-weekly-revoked'), /no longer a member/)
    assert.equal(await prisma.run.count({ where: { triggerId: trigger.id } }), 1,
      'revoked schedule must record a refusal without starting another run')
    assert.equal((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: trigger.id } })).enabled, false)
  } finally {
    await cleanupScope(prisma, pipeline.pool, scope, runIds)
    await pipeline.stop()
    await server.close()
  }
})
