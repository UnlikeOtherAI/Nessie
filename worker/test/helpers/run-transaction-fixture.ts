import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { AuthorizedActionContextSchema, RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { ensurePersonalAssistantBootstrap } from '../../../api/src/services/personal-assistant.js'
import { claimRunForExecution, withRunExecutorFence } from '../../src/run/execute/lifecycle.js'
import { completeRunExecution } from '../../src/run/execute/completion.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import type { ExecutionDependencies, RunContext } from '../../src/run/execute/types.js'
import { notificationWorkerFixture } from './notification-worker-fixture.js'

type CaseOptions = {
  agentKind?: 'personal_assistant' | 'shared'
  linkEarlierMessage?: boolean
  replyRoot?: boolean
  withActiveTodo?: boolean
}

/** One real UOA issuer, queued source, worker claim and restricted transaction per case. */
export const createRunTransactionFixture = async () => {
  const worker = await notificationWorkerFixture({ runQueueDeadlineMs: 120_000 })
  const organizationId = worker.org.id
  const teamId = worker.teams[0]!.id
  const userId = worker.author.userId
  const own = { organizationId, teamId, isolationState: 'active' }

  const createCase = async (options: CaseOptions = {}) => {
    const seeded = await worker.run(async () => {
      const assistant = options.agentKind === 'personal_assistant'
        ? await ensurePersonalAssistantBootstrap(worker.db, { organizationId, userId })
        : null
      const assistantHome = assistant && options.withActiveTodo
      const project = assistantHome
        ? await worker.db.project.findFirstOrThrow({ where: { channels: { some: { id: assistant.channelId } } } })
        : await worker.db.project.create({ data: { ...own, name: `Run transaction ${randomUUID()}` } })
      const channel = assistantHome
        ? await worker.db.channel.findUniqueOrThrow({ where: { id: assistant.channelId } })
        : await worker.db.channel.create({ data: { ...own, projectId: project.id,
          label: 'Run transaction', slug: `run-transaction-${randomUUID()}`,
          type: 'standard', visibility: 'public' } })
      const agent = assistant
        ? await worker.db.agent.findUniqueOrThrow({ where: { id: assistant.agentId } })
        : await worker.db.agent.create({ data: { ...own, name: 'Run transaction agent',
          agentKind: 'shared', ownerUserId: userId, visibility: 'team' } })
      const thread = assistantHome
        ? await worker.db.thread.findUniqueOrThrow({ where: { id: assistant.threadId } })
        : await worker.db.thread.create({ data: { ...own, channelId: channel.id,
          title: 'Run transaction thread' } })
      const earlier = options.linkEarlierMessage
        ? await worker.db.message.create({ data: { ...own, threadId: thread.id, userId,
          content: 'The earlier message this answer references', role: 'user' } })
        : null
      const root = options.replyRoot
        ? await worker.db.message.create({ data: { ...own, threadId: thread.id, userId,
          content: 'Original root', role: 'user' } })
        : null
      const message = await worker.db.message.create({ data: { ...own, threadId: thread.id, userId,
        content: 'Original request', role: 'user', ...(root ? { rootMessageId: root.id } : {}) } })
      const run = await worker.db.run.create({ data: { ...own, agentId: agent.id, threadId: thread.id,
        status: 'pending', principalUserId: userId, ...(root ? { replyRootMessageId: root.id } : {}) } })
      const task = await worker.db.task.create({ data: { ...own, agentId: agent.id,
        projectId: project.id, runId: run.id } })
      const todo = options.withActiveTodo
        ? await worker.db.agentTodo.create({ data: { ...own, agentId: agent.id, activeRunId: run.id,
          principalUserId: userId, threadId: thread.id, title: 'Active fixture todo' } })
        : null
      return { agent, channel, earlier, message, project, root, run, task, thread, todo }
    })

    const actorContext = AuthorizedActionContextSchema.parse({
      actor: { actorId: userId, actorType: 'user' },
      actionContext: { channelId: seeded.channel.id, projectId: seeded.project.id,
        requestId: randomUUID(), taskId: seeded.task.id, teamId, threadId: seeded.thread.id },
      tenant: { organizationId, projectId: seeded.project.id, teamId },
    })
    const payload = RunExecuteJobPayloadSchema.strict().parse({ actorContext, agentId: seeded.agent.id,
      messageId: seeded.message.id, runId: seeded.run.id, taskId: seeded.task.id, threadId: seeded.thread.id })
    const context = {
      agent: { agentKind: seeded.agent.agentKind, effort: 'medium', executionMode: 'inference',
        id: seeded.agent.id, model: null, name: seeded.agent.name, parentAgentId: null,
        provider: null, systemPrompt: null },
      boundAgentIds: [],
      channel: { id: seeded.channel.id, organizationId, projectId: seeded.project.id, teamId,
        systemChannelType: seeded.channel.systemChannelType, visibility: seeded.channel.visibility },
      consumedSources: createConsumedSourceSink(),
      run: { createdAt: seeded.run.createdAt, id: seeded.run.id, replyPlacement: null, threadId: seeded.thread.id },
      task: { id: seeded.task.id },
      ...(seeded.root ? { replyRootMessageId: seeded.root.id } : {}),
      ...(seeded.earlier ? { oneOnOnePlan: {
        acknowledgeWhenDone: false, earlier: { messageId: seeded.earlier.id, reference: 'link' },
      } } : {}),
    } satisfies RunContext
    const runAsWorker = <T>(body: () => Promise<T>): Promise<T> => worker.runExecution(payload, () =>
      withRunExecutorFence(seeded.run.id, async () => {
        const claim = await claimRunForExecution(worker.prisma, seeded.run.id)
        assert.equal(claim.claimed, true, 'The native run row must be claimable under its original worker job.')
        return body()
      }))
    const complete = (responseText: string) => runAsWorker(async () => {
      const deps = { prisma: worker.prisma, realtimeTransport: { publishSse: async () => undefined,
        publishWs: async () => undefined }, searchConfig: {} } as unknown as ExecutionDependencies
      await completeRunExecution(deps, payload, context, { planId: randomUUID(), rootStepId: randomUUID() }, {
        invocations: [], iterations: 1, memories: [], responseText, toolCallsUsed: 0,
      })
    })
    return { actorContext, complete, context, payload, runAsWorker, seeded }
  }

  return { createCase, organizationId, teamId, userId, worker, close: () => worker.close() }
}
