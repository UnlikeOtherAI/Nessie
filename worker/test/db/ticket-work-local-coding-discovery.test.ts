import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { assertExecutorMcpCallPayload, createExecutorCommand, localTicketCodingBindingAvailable,
  pollExecutorCommand } from '@nessie/executor-manage'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { localFixtureAdmission } from '../../test-harness/local-human-authority.js'
import { prepareRunExecutorToolset } from '../../src/run/execute/run-setup-executor.js'
import { prepareTicketWorkRun, withoutMcpTools } from '../../src/run/execute/ticket-work-standing-gate.js'
import { loadRunContext } from '../../src/run/execute/run-context.js'
import type { ExecutionDependencies } from '../../src/run/execute/types.js'
import { createRunToolCatalog } from '../../src/run/tool-catalog-adapter.js'
import { CODING_FACTS } from '../../../packages/team-admin/test/standing-policy-fixture.js'
import { deleteLocalAppsLane, LANE_SECRET, localAppsToolPolicy, seedLocalAppsExecutor } from './executor-lane-fixture.js'
import { drainTicketJobs, move, newTask, seedTicketWork } from './ticket-work-fixture.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('local ticket pickup discovers, loads and dispatches coding tools with its original computer binding', async () => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  const executorId = randomUUID()
  const runIds: string[] = []
  try {
    const toolPolicy = await localAppsToolPolicy(prisma, s.organizationId)
    await prisma.agent.update({ where: { id: s.agentId }, data: { toolPolicy } })
    await seedLocalAppsExecutor(prisma, s.actorContext, { executorId, agentId: s.agentId,
      organizationId: s.organizationId, userId: s.editorId, mcpServers: ['coding-sessions'],
      codingSessions: { ...CODING_FACTS, existingSessions: true, ticketQuestions: true } })
    const task = await newTask(prisma, s)
    await move(prisma, s, task.id, s.columns.inProgress)
    await drainTicketJobs(prisma, s, new Set())
    const run = await prisma.run.findFirstOrThrow({ where: { agentId: s.agentId, ticketWork: { taskId: task.id } } })
    const job = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute', runId: run.id } })
    const payload = RunExecuteJobPayloadSchema.parse(job.payload)
    runIds.push(run.id)
    const context = await loadRunContext(prisma, payload)
    assert.ok(context)
    const ticketWork = await prepareTicketWorkRun(prisma, { context, payload })
    assert.ok(ticketWork)
    const deps = { prisma, humanAuthorityAdmission: localFixtureAdmission(prisma),
      executorCommandEncryptionSecret: LANE_SECRET } as ExecutionDependencies
    const prepare = () => prepareRunExecutorToolset(deps, { context, hostOutput: null, payload, ticketWork, toolPolicy })
    const tools = await prepare()
    const catalogOf = (descriptors: typeof tools.descriptors) =>
      createRunToolCatalog({ builtins: [], executorDescriptors: descriptors, mcpToolset: withoutMcpTools() })
    const catalog = catalogOf(tools.descriptors)
    const ids = ['coding_session_list', 'coding_session_start', 'coding_session_wait', 'coding_session_answer']
    assert.ok(JSON.parse(catalog.execute({ action: 'search', query: 'coding session' }).output).matchCount > 0)
    const loaded = catalog.execute({ action: 'load', operationIds: ids })
    assert.equal(loaded.success, true, loaded.output)
    assert.ok(ids.every(id => catalog.isActive(id)))
    assert.equal(catalog.hasOperation('coding_session_push'), false)
    assert.equal((await tools.dispatch('coding_session_list', {}, 'ticket-list')).success, true)

    const [scope] = context.ticketWorkMachine!.coding
    assert.ok(scope)
    const binding = await prisma.executorBinding.findFirstOrThrow({ where: { runId: run.id, executorId, operationKey: 'mcp.call' } })
    const target = { bindingId: binding.id, executorId, runId: run.id }
    const actor = payload.actorContext
    const owner = { agentId: s.agentId, actorUserId: s.editorId, contextId: scope.contextId }
    const body = (tool: string, args: Record<string, unknown>) => ({
      runId: run.id, owner, args: { server: 'coding-sessions', tool, arguments: args },
    })
    const request = body('session_list', { managedOnly: true })
    await assert.rejects(assertExecutorMcpCallPayload(prisma, binding.id, body('session_list', {}), actor))
    await assert.rejects(assertExecutorMcpCallPayload(prisma, binding.id, body('session_user_action', {}), actor))
    await assert.rejects(assertExecutorMcpCallPayload(prisma, binding.id, body('session_status', { sessionId: randomUUID() }), actor))
    assert.equal(await localTicketCodingBindingAvailable(prisma, actor, { ...target, executorId: randomUUID() }), false)
    assert.equal(await localTicketCodingBindingAvailable(prisma, { ...actor,
      actionContext: { ...actor.actionContext, purpose: 'other' } }, target), false)

    const commandId = randomUUID()
    await prisma.$transaction(async tx => {
      const queue = await tx.queueJob.create({ data: { topic: 'executor.command', payload: { commandId }, status: 'processing' } })
      const call = await tx.toolCall.create({ data: { runId: run.id, agentId: s.agentId, executorBindingId: binding.id,
        toolName: ids[0]!, inputSummary: 'List ticket sessions', startedAt: new Date() } })
      await createExecutorCommand(tx, { bindingId: binding.id, commandId, toolCallId: call.id, queueJobId: queue.id,
        actorContext: actor, encryptionSecret: LANE_SECRET, expiresAt: new Date(Date.now() + 60_000), payload: request })
    })
    const poll = () => pollExecutorCommand(prisma, LANE_SECRET, executorId, new Date(), { humanAuthority: deps.humanAuthorityAdmission })
    assert.deepEqual((await poll())?.payload, request)
    const saved = await prisma.executorCommand.findUniqueOrThrow({ where: { id: commandId } })
    assert.deepEqual((saved.humanAuthority as { actor: unknown }).actor, { actorId: s.agentId, actorType: 'agent' })
    await prisma.executorPrivateAssignment.deleteMany({ where: { executorId, agentId: s.agentId } })
    assert.equal(await poll(), null, 'a command waiting for its receipt is fenced on redelivery')
    assert.equal((await tools.dispatch('coding_session_list', {}, 'revoked-list')).success, false)
    assert.equal(catalogOf((await prepare()).descriptors).execute({ action: 'load', operationIds: ids }).success, false)
  } finally {
    try {
      await deleteLocalAppsLane(prisma, { executorId, organizationId: s.organizationId, runIds })
      await s.cleanup()
    } finally { await prisma.$disconnect() }
  }
})
