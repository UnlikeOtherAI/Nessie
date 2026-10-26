// Full ordinary message → mock inference → real Clients tool → API-owned Task
// service → PostgreSQL proof. No customer/provider send is installed or invoked.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import type { MockScenario } from '@nessie/mock-llm'

process.env.NESSIE_DB_URL ??= process.env.DATABASE_URL
process.env.NESSIE_MODEL_PROVIDER = 'openai'
process.env.NESSIE_MODEL_API_KEY = 'mock-token'
process.env.OPENAI_API_KEY = 'mock-token'

const main = async () => {
  if (!process.env.DATABASE_URL) throw new Error('An exclusive migrated DATABASE_URL is required')
  const { createMockLlmServer, MockScenarioSchema } = await import('@nessie/mock-llm')
  let active: MockScenario = MockScenarioSchema.parse({ name: 'client-tasks-placeholder', turns: [{ text: 'Ready' }] })
  const server = await createMockLlmServer({ scenario: active, mainScenarioResolver: () => active })
  process.env.NESSIE_MODEL_BASE_URL = `${server.url}/v1`
  const { cleanupScope, seedScope, seedRun, startMockPipeline } = await import('./pipeline.js')
  const { createCommsContactAgentOperation } = await import('../../api/src/services/comms/contacts/agent-operations.js')
  const { registerCommsContactAgentRoute } = await import('../../api/src/routes/comms/contact-agent.js')
  const { createClientsIdentityTransport } = await import('../src/run/clients-identity-transport.js')
  const Fastify = createRequire(new URL('../../api/package.json', import.meta.url))('fastify')
  const { deliverClientTaskReminder } = await import('@nessie/team-admin')
  const pipeline = await startMockPipeline({ workers: 1 })
  const scope = await seedScope(pipeline.prisma, 'client-tasks-chat')
  const runIds: string[] = []
  let savedTaskId = ''
  const { prisma } = pipeline
  const workerSecret = randomUUID()
  const apiDeps = { prisma, config: { integrations: { deepCrmMcpUrl: '' } },
    encryptionKeyRing: 'ci-test-dedicated-encryption-root-material',
    localInferenceRelay: { authorizesWorker: (header: unknown) => header === `Bearer ${workerSecret}` },
  } as never
  const crm = { get: async () => ({ record: { displayName: 'Synthetic Prospect Ltd' } }) } as never
  const app = Fastify()
  registerCommsContactAgentRoute(app, apiDeps, createCommsContactAgentOperation(apiDeps, { crm }))
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  pipeline.deps.clientsIdentityOperation = createClientsIdentityTransport({ origins: [origin], secret: workerSecret })
  try {
    await prisma.agent.update({ where: { id: scope.agentId }, data: { visibility: 'team', agentKind: 'shared',
      toolPolicy: { clients_tasks: true, tool_catalog: true } } })
    await prisma.agentBinding.create({ data: { agentId: scope.agentId, channelId: scope.channelId } })
    await prisma.project.update({ where: { id: scope.projectId }, data: { teamId: scope.teamId } })
    assert.equal(await prisma.commsEndpoint.count({ where: { organizationId: scope.organizationId } }), 0)
    const ask = async (message: string, args: Record<string, unknown>) => {
      active = MockScenarioSchema.parse({ name: `client-tasks-${runIds.length}`, utility: { text: '{"decision":"allow"}' },
        turns: [
          { toolCalls: [{ toolName: 'tool_catalog', arguments: { action: 'load', operationIds: ['clients_tasks'] } }] },
          { toolCalls: [{ toolName: 'clients_tasks', toolCallId: `client-task-action-${runIds.length}`, arguments: args }] },
          { toolCalls: [{ toolName: 'clients_tasks', arguments: { action: 'list', assignee: 'me', state:
            args.action === 'cancel' || args.action === 'complete' ? 'history' : 'open' } }] },
          { text: 'The saved next step and reminder are visible in Clients Tasks.' },
        ] })
      const seeded = await seedRun(prisma, scope, message)
      await prisma.run.update({ where: { id: seeded.runId }, data: { triggerMessageId: seeded.messageId } })
      runIds.push(seeded.runId)
      await pipeline.enqueueRun(seeded.payload)
      const terminal = await pipeline.waitForTerminalRuns([seeded.runId], 90_000)
      assert.equal(terminal.get(seeded.runId), 'completed')
      const calls = await prisma.toolCall.findMany({ where: { runId: seeded.runId, toolName: 'clients_tasks' } })
      assert.equal(calls.length, 2, 'action and saved readback both ran through the real tool dispatcher')
      assert.ok(calls.every(call => call.success === true), JSON.stringify(calls.map(call => ({ success: call.success,
        outputPreview: call.outputPreview }))))
      return seeded
    }
    const reference = { provider: 'deepcrm', teamId: scope.teamId, objectId: 'company', recordId: 'synthetic-prospect' }
    await ask('For Synthetic Prospect Ltd, assign me a next step to prepare a tailored draft by 3 November 2027 at 10am London. Remind me at 9:30am. Do not send anything.',
      { action: 'create', title: 'Prepare tailored message draft', clientReference: reference,
        assigneeUserId: scope.userId, dueDate: '2027-11-03T10:00:00Z', remindAt: '2027-11-03T09:30:00Z' })
    const saved = await prisma.task.findFirstOrThrow({ where: { organizationId: scope.organizationId,
      clientReference: { path: ['recordId'], equals: 'synthetic-prospect' } }, select: { id: true } })
    savedTaskId = saved.id
    assert.ok(savedTaskId)
    const created = await prisma.task.findUniqueOrThrow({ where: { id: savedTaskId } })
    assert.equal(created.assigneeUserId, scope.userId)
    assert.equal(created.remindAt?.toISOString(), '2027-11-03T09:30:00.000Z')
    assert.equal(created.dueDate?.toISOString(), '2027-11-03T10:00:00.000Z')
    await ask('Posuň to prosím na pátého listopadu v deset a připomeň v 9:45. Čekám na kontakt provozovny.',
      { action: 'reschedule', taskId: savedTaskId, dueDate: '2027-11-05T10:00:00Z',
        remindAt: '2027-11-05T09:45:00Z', reason: 'Čekám na kontakt provozovny' })
    const moved = await prisma.task.findUniqueOrThrow({ where: { id: savedTaskId } })
    assert.equal(moved.reminderGeneration, 2)
    assert.equal(moved.remindAt?.toISOString(), '2027-11-05T09:45:00.000Z')
    assert.equal(await deliverClientTaskReminder(prisma, { taskId: savedTaskId, generation: 1 },
      new Date('2027-11-06T10:00:00Z')), false)
    assert.equal(await deliverClientTaskReminder(prisma, { taskId: savedTaskId, generation: 2 },
      new Date('2027-11-06T10:00:00Z')), true)
    assert.equal(await prisma.userAlert.count({ where: { taskId: savedTaskId, kind: 'task_due' } }), 1)
    await ask('cancel that followup pls, no reason needed', { action: 'cancel', taskId: savedTaskId })
    assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: savedTaskId } })).status, 'cancelled')
    assert.equal(await deliverClientTaskReminder(prisma, { taskId: savedTaskId, generation: 2 },
      new Date('2027-11-07T10:00:00Z')), false)
    assert.equal(await prisma.queueJob.count({ where: { topic: 'client-task.reminder',
      idempotencyKey: { startsWith: `client-task-reminder:${savedTaskId}:` } } }), 2,
    'original and replacement queue receipts remain intact')
    console.log(JSON.stringify({ result: 'passed', messages: 3, clientTaskToolCalls: 6,
      persistedTasks: 1, durableReminderReceipts: 2, deliveredAlerts: 1, finalStatus: 'cancelled',
      boundary: 'scripted inference and CRM fixture; real worker tools, HTTP transport, API sponsor, Task service, PostgreSQL queue and alert; zero outbound endpoints' }))
  } finally {
    if (savedTaskId) await prisma.queueJob.deleteMany({ where: { topic: 'client-task.reminder',
      idempotencyKey: { startsWith: `client-task-reminder:${savedTaskId}:` } } })
    await cleanupScope(prisma, pipeline.pool, scope, runIds)
    await app.close()
    await pipeline.stop()
    await server.close()
  }
}
await main()
