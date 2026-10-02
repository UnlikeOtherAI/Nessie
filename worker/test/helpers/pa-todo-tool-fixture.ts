import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { RunExecuteJobPayloadSchema, type RunExecuteJobPayload } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { notificationWorkerFixture } from './notification-worker-fixture.js'

type WorkerFixture = Awaited<ReturnType<typeof notificationWorkerFixture>>

export type TodoToolFixture = {
  agentId: string
  channel: Awaited<ReturnType<WorkerFixture['fixture']['channel']['create']>>
  executions: Map<string, RunExecuteJobPayload>
  messageIds: Set<string>
  organizationId: string
  otherAgentId: string
  projectId: string
  runIds: Set<string>
  taskIds: Set<string>
  threadId: string
  teamId: string
  userId: string
  worker: WorkerFixture
}

export type TodoToolContext = BuiltinToolRuntimeContext & {
  execute: <T>(body: () => Promise<T>) => Promise<T>
}

export const createTodoToolFixture = async (): Promise<TodoToolFixture> => {
  const worker = await notificationWorkerFixture()
  const organizationId = worker.org.id
  const teamId = worker.teams[0]!.id
  const userId = worker.author.userId
  const own = { organizationId, teamId, isolationState: 'active' }
  try {
    const project = await worker.fixture.project.create({ data: { ...own, name: `Todo tool ${randomUUID()}` } })
    const channel = await worker.fixture.channel.create({ data: { ...own, projectId: project.id,
      label: 'To-do tool channel', slug: `todo-${randomUUID()}`, type: 'standard', visibility: 'public' } })
    const thread = await worker.fixture.thread.create({ data: { ...own, channelId: channel.id,
      title: 'To-do tool thread' } })
    const agent = await worker.fixture.agent.create({ data: { ...own, name: 'To-do tool agent',
      agentKind: 'shared', todosEnabled: true } })
    const otherAgent = await worker.fixture.agent.create({ data: { ...own, name: 'Other to-do tool agent',
      agentKind: 'shared', todosEnabled: true } })
    return { agentId: agent.id, channel, executions: new Map(), messageIds: new Set(), organizationId,
      otherAgentId: otherAgent.id, projectId: project.id, runIds: new Set(), taskIds: new Set(), threadId: thread.id,
      teamId, userId, worker }
  } catch (error) {
    await worker.close().catch(() => {})
    throw error
  }
}

export const createTodoToolRun = async (
  fixture: TodoToolFixture,
  status: 'completed' | 'running' = 'running',
  agentId = fixture.agentId,
): Promise<string> => {
  const { worker } = fixture
  const own = { organizationId: fixture.organizationId, teamId: fixture.teamId, isolationState: 'active' }
  const message = await worker.fixture.message.create({ data: { ...own, threadId: fixture.threadId,
    userId: fixture.userId, content: 'Use the to-do tool.', role: 'user' } })
  fixture.messageIds.add(message.id)
  const run = await worker.fixture.run.create({ data: { ...own, agentId, status,
    threadId: fixture.threadId, principalUserId: fixture.userId, executorToken: randomUUID() } })
  fixture.runIds.add(run.id)
  const task = await worker.fixture.task.create({ data: { ...own, agentId,
    projectId: fixture.projectId, runId: run.id } })
  fixture.taskIds.add(task.id)
  const actorContext = { actor: { actorId: fixture.userId, actorType: 'user' as const },
    tenant: { organizationId: fixture.organizationId, teamId: fixture.teamId, projectId: fixture.projectId },
    actionContext: { requestId: randomUUID() } }
  const payload = RunExecuteJobPayloadSchema.strict().parse({ actorContext, agentId,
    messageId: message.id, runId: run.id, taskId: task.id, threadId: fixture.threadId })
  fixture.executions.set(run.id, payload)
  return run.id
}

export const todoToolContextFor = (
  prisma: PrismaClient,
  fixture: TodoToolFixture,
  runId: string,
  agentId = fixture.agentId,
  publish: (...args: unknown[]) => void = () => undefined,
): TodoToolContext => {
  const payload = fixture.executions.get(runId)
  assert.ok(payload, `Missing declared run.execute payload for ${runId}`)
  const context = {
    actorContext: payload.actorContext,
    agentId,
    agentKind: 'shared' as const,
    channel: fixture.channel,
    ledgerIdentity: null,
    prisma,
    realtimeTransport: { publishWs: async (...args: unknown[]) => { publish(...args) } },
    run: { id: runId, messageId: payload.messageId, threadId: payload.threadId },
    toolCallId: null,
  } as unknown as TodoToolContext
  context.execute = async <T>(body: () => Promise<T>): Promise<T> =>
    fixture.worker.runExecution(payload, async () => body())
  return context
}

export const closeTodoToolFixture = async (fixture: TodoToolFixture): Promise<void> => {
  const { worker } = fixture
  try {
    await resetTodoToolCase(fixture)
    const where = { organizationId: fixture.organizationId }
    await worker.fixture.thread.deleteMany({ where })
    await worker.fixture.agent.deleteMany({ where })
    await worker.fixture.channel.deleteMany({ where })
    await worker.fixture.project.deleteMany({ where })
  } finally {
    await worker.close()
  }
}

/** Clear case-owned rows while retaining the suite's single original issuer and relay. */
export const resetTodoToolCase = async (fixture: TodoToolFixture): Promise<void> => {
  const { worker } = fixture
  const where = { organizationId: fixture.organizationId }
  await worker.fixture.agentTodoStep.deleteMany({ where })
  await worker.fixture.agentTodo.deleteMany({ where })
  await worker.fixture.agentTodoTemplate.deleteMany({ where })
  await worker.fixture.approvalRequest.deleteMany({ where })
  if (fixture.taskIds.size) {
    await worker.fixture.task.deleteMany({ where: { ...where, id: { in: [...fixture.taskIds] } } })
  }
  if (fixture.runIds.size) {
    await worker.fixture.run.deleteMany({ where: { ...where, id: { in: [...fixture.runIds] } } })
  }
  if (fixture.messageIds.size) {
    await worker.fixture.message.deleteMany({ where: { ...where, id: { in: [...fixture.messageIds] } } })
  }
  fixture.taskIds.clear()
  fixture.runIds.clear()
  fixture.messageIds.clear()
  fixture.executions.clear()
}
