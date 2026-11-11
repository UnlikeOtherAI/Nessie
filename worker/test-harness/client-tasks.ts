// Full ordinary message → mock inference → real Clients tool → API-owned Task
// service → PostgreSQL proof. No customer/provider send is installed or invoked.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import type { ProviderMessage } from '@nessie/runtime'
import type { MockScenario } from '@nessie/mock-llm'

process.env.NESSIE_DB_URL ??= process.env.DATABASE_URL
process.env.NESSIE_MODEL_PROVIDER = 'openai'
process.env.NESSIE_MODEL_NAME = 'mock-model'
process.env.NESSIE_MODEL_API_KEY = 'mock-token'
process.env.OPENAI_API_KEY = 'mock-token'

const main = async () => {
  if (!process.env.DATABASE_URL) throw new Error('An exclusive migrated DATABASE_URL is required')
  const { createMockLlmServer, MockScenarioSchema } = await import('@nessie/mock-llm')
  let active: MockScenario = MockScenarioSchema.parse({ name: 'client-tasks-placeholder', turns: [{ text: 'Ready' }] })
  let resolveScenario = (_messages: readonly ProviderMessage[]) => active
  const server = await createMockLlmServer({ scenario: active,
    mainScenarioResolver: ({ messages }) => resolveScenario(messages) })
  process.env.NESSIE_MODEL_BASE_URL = `${server.url}/v1`
  const { cleanupScope, seedScope, seedRun, startMockPipeline } = await import('./pipeline.js')
  const { createCommsContactAgentOperation } = await import('../../api/src/services/comms/contacts/agent-operations.js')
  const { registerCommsContactAgentRoute } = await import('../../api/src/routes/comms/contact-agent.js')
  const { createClientsIdentityTransport } = await import('../src/run/clients-identity-transport.js')
  const Fastify = createRequire(new URL('../../api/package.json', import.meta.url))('fastify')
  const { deliverClientTaskReminder, seedDefaultBoard } = await import('@nessie/team-admin')
  const pipeline = await startMockPipeline({ workers: 1 })
  const scope = await seedScope(pipeline.prisma, 'client-tasks-chat')
  const runIds: string[] = []
  let savedTaskId = ''
  const reminderAbort = new AbortController()
  const { prisma } = pipeline
  const workerSecret = randomUUID()
  const apiDeps = { prisma, config: { integrations: { deepCrmMcpUrl: '' } },
    encryptionKeyRing: 'ci-test-dedicated-encryption-root-material',
    localInferenceRelay: { authorizesWorker: (header: unknown) => header === `Bearer ${workerSecret}` },
  } as never
  const prospectId = randomUUID()
  const crm = {
    list: async (_actor: unknown, _kind: unknown, query: { teamId: string; query: string }) => {
      assert.equal(query.teamId, scope.teamId)
      assert.equal(query.query, 'Synthetic Prospect Ltd')
      return { records: [{ id: prospectId, displayName: 'Synthetic Prospect Ltd', provider: 'deepcrm',
        teamId: scope.teamId, objectId: 'company' }], scopes: [{ status: 'ready' }], nextCursor: null }
    },
    get: async (_actor: unknown, _scope: unknown, id: string) => {
      assert.equal(id, prospectId, 'creation rechecks the exact CRM reference the search resolved')
      return { record: { displayName: 'Synthetic Prospect Ltd' } }
    },
  } as never
  const app = Fastify()
  registerCommsContactAgentRoute(app, apiDeps, createCommsContactAgentOperation(apiDeps, { crm }))
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  pipeline.deps.clientsIdentityOperation = createClientsIdentityTransport({ origins: [origin], secret: workerSecret })
  try {
    await prisma.agent.update({ where: { id: scope.agentId }, data: { visibility: 'team', agentKind: 'shared',
      toolPolicy: { clients_tasks: true, tool_catalog: true } } })
    await prisma.agentBinding.create({ data: { agentId: scope.agentId, channelId: scope.channelId } })
    await prisma.project.update({ where: { id: scope.projectId }, data: { teamId: scope.teamId } })
    await prisma.$transaction(tx => seedDefaultBoard(tx, { id: scope.projectId, organizationId: scope.organizationId }))
    assert.equal(await prisma.commsEndpoint.count({ where: { organizationId: scope.organizationId } }), 0)
    const ask = async (message: string, args: Record<string, unknown>) => {
      resolveScenario = messages => {
        const result = (id: string) => {
          const message = messages.find(message => message.role === 'tool' && message.toolCallId === id)
          if (!message || message.role !== 'tool') return null
          try { return JSON.parse(message.content.split('\n', 1)[0]!) } catch { return null }
        }
        const company = result('client-task-resolve')?.records[0]?.reference
        const companyFilter = company ? { provider: company.provider, objectId: company.objectId,
          recordId: company.recordId } : {}
        const assignee = result('client-task-people')?.find((person: { id: string }) => person.id === scope.userId)
        const listed = result('client-task-find')?.items[0]?.task
        const actualArgs = args.action === 'create'
          ? { ...args, ...(company ? { clientReference: company } : {}),
              ...(assignee ? { assigneeUserId: assignee.id } : {}) }
          : { ...args, ...(listed ? { taskId: listed.id } : {}) }
        const call = (id: string, arguments_: Record<string, unknown>) => ({ toolCalls: [{
          toolName: 'clients_tasks', toolCallId: id, arguments: arguments_,
        }] })
        active = MockScenarioSchema.parse({ name: `client-tasks-${runIds.length}`,
          utility: { text: '{"decision":"allow"}' }, turns: [
            { toolCalls: [{ toolName: 'tool_catalog', arguments: { action: 'load', operationIds: ['clients_tasks'] } }] },
            call('client-task-resolve', { action: 'search', kind: 'business', query: 'Synthetic Prospect Ltd' }),
            args.action === 'create' ? call('client-task-people', { action: 'people' })
              : call('client-task-find', { action: 'list', assignee: 'me', state: 'open',
                  ...companyFilter }),
            call(`client-task-action-${runIds.length}`, actualArgs),
            args.action === 'create' ? call('client-task-readback', { action: 'list', assignee: 'me', state: 'open',
                ...companyFilter })
              : call('client-task-readback', { action: 'read', ...(listed ? { taskId: listed.id } : {}) }),
            { text: 'The saved next step and reminder are visible in Clients Tasks.' },
          ] })
        return active
      }
      const seeded = await seedRun(prisma, scope, message)
      await prisma.run.update({ where: { id: seeded.runId }, data: { triggerMessageId: seeded.messageId } })
      runIds.push(seeded.runId)
      await pipeline.enqueueRun(seeded.payload)
      const terminal = await pipeline.waitForTerminalRuns([seeded.runId], 90_000)
      if (terminal.get(seeded.runId) !== 'completed') {
        const run = await prisma.run.findUnique({ where: { id: seeded.runId } })
        console.error(JSON.stringify({ runFailureStatus: run?.status, calls: await prisma.toolCall.findMany({
          where: { runId: seeded.runId }, select: { toolName: true, success: true, outputPreview: true } }) }))
      }
      assert.equal(terminal.get(seeded.runId), 'completed')
      const calls = await prisma.toolCall.findMany({ where: { runId: seeded.runId, toolName: 'clients_tasks' } })
      assert.equal(calls.length, 4, 'company/people lookup, action and saved readback use the real tool dispatcher')
      assert.ok(calls.every(call => call.success === true), JSON.stringify(calls.map(call => ({ success: call.success,
        outputPreview: call.outputPreview }))))
      return seeded
    }
    await ask('For Synthetic Prospect Ltd, assign me a next step to prepare a tailored draft by 3 November 2027 at 10am London. Remind me at 9:30am. Do not send anything.',
      { action: 'create', title: 'Prepare tailored message draft', dueDate: '2027-11-03T10:00:00Z', remindAt: '2027-11-03T09:30:00Z' })
    const saved = await prisma.task.findFirstOrThrow({ where: { organizationId: scope.organizationId,
      clientReference: { path: ['recordId'], equals: prospectId } }, select: { id: true } })
    savedTaskId = saved.id
    assert.ok(savedTaskId)
    const created = await prisma.task.findUniqueOrThrow({ where: { id: savedTaskId } })
    assert.equal(created.assigneeUserId, scope.userId)
    assert.equal(created.projectId, scope.projectId, 'saved destination is the actual bound project conversation')
    assert.equal(created.remindAt?.toISOString(), '2027-11-03T09:30:00.000Z')
    assert.equal(created.dueDate?.toISOString(), '2027-11-03T10:00:00.000Z')
    await ask('Pro Synthetic Prospect Ltd posuň přípravu zprávy na pátého listopadu v deset a připomeň v 9:45. Čekám na kontakt provozovny.',
      { action: 'reschedule', dueDate: '2027-11-05T10:00:00Z',
        remindAt: '2027-11-05T09:45:00Z', reason: 'Čekám na kontakt provozovny' })
    const moved = await prisma.task.findUniqueOrThrow({ where: { id: savedTaskId } })
    assert.equal(moved.reminderGeneration, 2)
    assert.equal(moved.remindAt?.toISOString(), '2027-11-05T09:45:00.000Z')
    assert.equal(await deliverClientTaskReminder(prisma, { taskId: savedTaskId, generation: 1 },
      new Date('2027-11-06T10:00:00Z')), false)
    assert.equal(await deliverClientTaskReminder(prisma, { taskId: savedTaskId, generation: 2 },
      new Date('2027-11-06T10:00:00Z')), true)
    assert.equal(await prisma.userAlert.count({ where: { taskId: savedTaskId, kind: 'task_due' } }), 1)
    await ask('Move the Synthetic Prospect Ltd draft to the same time next week, keep the reminder lead time pls',
      { action: 'reschedule', dueDate: '2027-11-12T10:00:00Z' })
    const shifted = await prisma.task.findUniqueOrThrow({ where: { id: savedTaskId } })
    assert.equal(shifted.reminderGeneration, 3)
    assert.equal(shifted.remindAt?.toISOString(), '2027-11-12T09:45:00.000Z',
      'chat reschedule without a new reminder preserves the saved 15-minute lead')
    const liveReminder = new Date(Date.now() + 3000).toISOString()
    await ask('Keep the Synthetic Prospect Ltd deadline, but remind me in a few seconds here. Do not contact anyone.',
      { action: 'reschedule', dueDate: '2027-11-12T10:00:00Z', remindAt: liveReminder })
    const { ClientTaskReminderJobSchema, CLIENT_TASK_REMINDER_TOPIC } = await import('@nessie/schemas')
    pipeline.queueProvider.subscribe(CLIENT_TASK_REMINDER_TOPIC, async job => {
      await deliverClientTaskReminder(prisma, ClientTaskReminderJobSchema.parse(job.payload))
    }, { signal: reminderAbort.signal })
    const deliveryDeadline = Date.now() + 30_000
    let delivered = false
    while (Date.now() < deliveryDeadline) {
      const receipt = await prisma.queueJob.findFirstOrThrow({ where: {
        idempotencyKey: `client-task-reminder:${savedTaskId}:4` } })
      if (receipt.status === 'done') {
        assert.ok(receipt.completedAt && receipt.completedAt >= new Date(liveReminder))
        delivered = true
        break
      }
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    assert.ok(delivered, 'the real queue consumer claims and acknowledges the chat-scheduled reminder')
    assert.equal(await prisma.userAlert.count({ where: { taskId: savedTaskId, kind: 'task_due' } }), 2)
    await ask('cancel the Synthetic Prospect Ltd draft followup pls, no reason needed', { action: 'cancel' })
    assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: savedTaskId } })).status, 'cancelled')
    assert.equal(await deliverClientTaskReminder(prisma, { taskId: savedTaskId, generation: 4 },
      new Date('2027-11-13T10:00:00Z')), false)
    assert.equal(await prisma.queueJob.count({ where: { topic: 'client-task.reminder',
      idempotencyKey: { startsWith: `client-task-reminder:${savedTaskId}:` } } }), 4,
    'original and replacement queue receipts remain intact')
    console.log(JSON.stringify({ result: 'passed', messages: 5, clientTaskToolCalls: 20,
      persistedTasks: 1, durableReminderReceipts: 4, deliveredAlerts: 2, queueConsumerDeliveries: 1, finalStatus: 'cancelled',
      boundary: 'scripted inference and CRM fixture; real worker tools, HTTP transport, API sponsor, Task service, PostgreSQL queue and alert; zero outbound endpoints' }))
  } finally {
    reminderAbort.abort()
    if (savedTaskId) await prisma.queueJob.deleteMany({ where: { topic: 'client-task.reminder',
      idempotencyKey: { startsWith: `client-task-reminder:${savedTaskId}:` } } })
    const settleDeadline = Date.now() + 10_000
    while (Date.now() < settleDeadline && await prisma.queueJob.count({ where: {
      topic: 'run.execute', status: 'processing', OR: runIds.map(runId => ({ payload: { path: ['runId'], equals: runId } })),
    } })) await new Promise(resolve => setTimeout(resolve, 25))
    await cleanupScope(prisma, pipeline.pool, scope, runIds)
    await app.close()
    await pipeline.stop()
    await server.close()
  }
}
await main()
