import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { parseAgentTodoSteps } from '@nessie/db'
import {
  cancelAgentTodo, releaseAgentTodosForTerminalRun, startAgentTodoForRun, updateAgentTodoStep,
} from '@nessie/team-admin'
import {
  parseAgentId, parseOrganizationId, parseRunId, parseTaskId, parseTeamId, parseThreadId,
  type RunExecuteJobPayload,
} from '@nessie/schemas'

import { completeRunExecution } from '../../src/run/execute/completion.js'
import { claimRunForExecution, withRunExecutorFence } from '../../src/run/execute/lifecycle.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import type { ExecutionDependencies, RunContext } from '../../src/run/execute/types.js'
import { runDatabaseTest } from './support.js'

const withFixture = async (
  personal: boolean,
  work: (fixture: Awaited<ReturnType<typeof seedFixture>>) => Promise<void>,
): Promise<void> => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()
  try {
    await work(await seedFixture(prisma, organizationId, userId, personal))
  } finally {
    const runs = await prisma.run.findMany({ where: { agent: { organizationId } }, select: { id: true } })
    await prisma.queueJob.deleteMany({ where: {
      idempotencyKey: { in: runs.map(({ id }) => `run-completion-followup:${id}`) },
    } })
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.$disconnect()
  }
}

const seedFixture = async (
  prisma: PrismaClient,
  organizationId: string,
  userId: string,
  personal: boolean,
) => {
  await prisma.organization.create({ data: { id: organizationId, name: 'Todo completion fixture' } })
  await prisma.user.create({ data: { id: userId, email: `${userId}@test.invalid`, displayName: 'Fixture' } })
  const project = await prisma.project.create({ data: { organizationId, name: 'Work' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Team' } })
  const agent = await prisma.agent.create({ data: {
    organizationId, name: 'Researcher', todosEnabled: true,
    ...(personal ? { agentKind: 'personal_assistant', systemManaged: true,
      delegationMode: 'act_as_requesting_user', surfacePolicy: 'dm_only' } : {
      projectId: project.id, teamId: team.id,
    }),
  } })
  const channel = await prisma.channel.create({ data: {
    organizationId, projectId: project.id, teamId: team.id, label: 'Work', slug: `todos-${randomUUID()}`,
    ...(personal ? { visibility: 'private', type: 'dm', systemChannelType: 'personal_assistant',
      dmKey: `pa:${organizationId}:${userId}:${team.id}` } : {}),
  } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const run = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id, status: 'pending' } })
  const task = await prisma.task.create({ data: { agentId: agent.id, organizationId, runId: run.id } })
  const payload: RunExecuteJobPayload = {
    actorContext: {
      actor: { actorId: userId, actorType: 'user' },
      actionContext: { requestId: randomUUID(), teamId: parseTeamId(team.id), threadId: parseThreadId(thread.id) },
      tenant: { organizationId: parseOrganizationId(organizationId), teamId: parseTeamId(team.id) },
    },
    agentId: parseAgentId(agent.id), interactive: true, messageId: randomUUID(),
    runId: parseRunId(run.id), taskId: parseTaskId(task.id), threadId: parseThreadId(thread.id),
  }
  const context = {
    agent: { agentKind: agent.agentKind, id: agent.id, effort: 'medium', executionMode: 'inference',
      model: null, name: agent.name, parentAgentId: null, provider: null, systemPrompt: null },
    boundAgentIds: [], channel, consumedSources: createConsumedSourceSink(),
    run: { createdAt: run.createdAt, id: run.id, replyPlacement: null, threadId: thread.id },
    task: { id: task.id },
  } satisfies RunContext
  const identity = { agentId: agent.id, organizationId, teamId: team.id,
    principalUserId: personal ? userId : null }
  const start = (title: string) => startAgentTodoForRun(prisma, {
    ...identity, runId: run.id, threadId: thread.id, title,
    steps: [{ title: 'Check evidence', instructions: 'Read the source and save the result.' }],
  })
  const finish = (todo: Awaited<ReturnType<typeof start>>) => updateAgentTodoStep(prisma, {
    ...identity, actor: { id: agent.id, type: 'agent' }, todoId: todo.id,
    key: todo.steps[0]!.key, requiredLiveRunId: run.id, status: 'completed', note: 'Evidence saved.',
  })
  const complete = async (execution = { run, task }) => {
    const nextContext = { ...context, run: { ...context.run, id: execution.run.id,
      createdAt: execution.run.createdAt }, task: { id: execution.task.id } }
    const nextPayload = { ...payload, runId: parseRunId(execution.run.id), taskId: parseTaskId(execution.task.id) }
    await completeRunExecution({ prisma } as ExecutionDependencies, nextPayload, nextContext,
      { planId: randomUUID(), rootStepId: randomUUID() },
      { invocations: [], iterations: 1, memories: [], responseText: 'The supplier comparison is ready.',
        toolCallsUsed: 0 })
    const message = await prisma.message.findFirstOrThrow({ where: { threadId: thread.id, role: 'assistant' } })
    assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: execution.run.id } })).goalOwnerId, null)
    assert.equal(await prisma.outcomeJob.count({ where: { organizationId } }), 0)
    return (message.metadata as { todoRef?: { todoId: string } } | null)?.todoRef?.todoId
  }
  return { prisma, organizationId, team, agent, thread, run, identity, start, finish, complete }
}

for (const personal of [false, true]) {
  for (const lateEdit of [false, true]) {
    const scope = personal ? 'private' : 'shared'
    runDatabaseTest(`${scope} completion attaches current work${lateEdit ? ' after an older checklist edit' : ''}`,
      async () => withFixture(personal, async (fixture) => {
        await withRunExecutorFence(fixture.run.id, async () => {
          assert.equal((await claimRunForExecution(fixture.prisma, fixture.run.id)).claimed, true)
          const earlier = await fixture.start('Find suppliers')
          await assert.rejects(fixture.start('Compare suppliers'), /already working/)
          await fixture.finish(earlier)
          const current = await fixture.start('Compare suppliers')
          // Even a later human edit of the finished checklist must not displace live work.
          if (lateEdit) await fixture.prisma.agentTodo.update({ where: { id: earlier.id },
            data: { updatedAt: new Date('2099-01-01T00:00:00Z') } })
          assert.equal(await fixture.complete(), current.id)
          const persisted = await fixture.prisma.agentTodo.findUniqueOrThrow({ where: { id: current.id } })
          assert.equal(persisted.status, 'running')
          assert.equal(persisted.activeRunId, fixture.run.id)
          assert.equal(persisted.principalUserId, fixture.identity.principalUserId)
          assert.equal(persisted.teamId, fixture.team.id)
          const earlierRow = await fixture.prisma.agentTodo.findUniqueOrThrow({
            where: { id: earlier.id },
            select: { steps: true },
          })
          assert.equal(parseAgentTodoSteps(earlierRow.steps)[0]?.note, 'Evidence saved.')
        })
      }))
  }
}

runDatabaseTest('completion shows the latest finished checklist when all work is complete', async () =>
  withFixture(false, async (fixture) => {
    await withRunExecutorFence(fixture.run.id, async () => {
      assert.equal((await claimRunForExecution(fixture.prisma, fixture.run.id)).claimed, true)
      const earlier = await fixture.start('Find suppliers')
      await fixture.finish(earlier)
      const current = await fixture.start('Compare suppliers')
      await fixture.finish(current)
      await fixture.prisma.agentTodo.update({ where: { id: earlier.id }, data: {
        completedAt: new Date('2026-10-07T09:00:00Z'), updatedAt: new Date('2026-10-07T11:00:00Z'),
      } })
      await fixture.prisma.agentTodo.update({ where: { id: current.id }, data: {
        completedAt: new Date('2026-10-07T10:00:00Z'), updatedAt: new Date('2026-10-07T10:00:00Z'),
      } })
      assert.equal(await fixture.complete(), current.id)
      assert.equal((await fixture.prisma.agentTodo.findUniqueOrThrow({ where: { id: current.id } })).status,
        'completed')
    })
  }))

runDatabaseTest('reply association excludes another run and another team', async () =>
  withFixture(false, async (fixture) => {
    const { prisma, identity, agent, thread, organizationId } = fixture
    const otherTeam = await prisma.team.create({ data: { projectId: fixture.team.projectId, name: 'Other team' } })
    const otherRun = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id, status: 'running' } })
    await startAgentTodoForRun(prisma, { ...identity, runId: otherRun.id, threadId: thread.id,
      title: 'Other work', steps: [{ title: 'Other step', instructions: 'Separate work.' }] })
    // The FK allows this row, but selected-team predicates must still exclude it.
    await prisma.agentTodo.create({ data: {
      agentId: agent.id, organizationId, teamId: otherTeam.id, activeRunId: fixture.run.id,
      threadId: thread.id, title: 'Different team', status: 'running',
    } })
    await withRunExecutorFence(fixture.run.id, async () => {
      assert.equal((await claimRunForExecution(prisma, fixture.run.id)).claimed, true)
      assert.equal(await fixture.complete(), undefined)
    })
  }))

runDatabaseTest('private reply association never adopts another principal or a shared row', async () =>
  withFixture(true, async (fixture) => {
    const { prisma, agent, organizationId, team, thread } = fixture
    const otherUserId = randomUUID()
    await prisma.user.create({ data: { id: otherUserId, email: `${otherUserId}@test.invalid`, displayName: 'Other' } })
    try {
      await assert.rejects(prisma.agentTodo.create({ data: {
        agentId: agent.id, organizationId, teamId: team.id, principalUserId: null,
        activeRunId: fixture.run.id, threadId: thread.id, title: 'Unscoped row', status: 'running',
      } }), /agent_todo_principal_required/)
      const otherHome = await prisma.channel.create({ data: {
        organizationId, projectId: team.projectId, teamId: team.id,
        label: 'Other private home', slug: `other-${randomUUID()}`, visibility: 'private', type: 'dm',
        systemChannelType: 'personal_assistant', dmKey: `pa:${organizationId}:${otherUserId}:${team.id}`,
      } })
      const otherThread = await prisma.thread.create({ data: { channelId: otherHome.id } })
      await prisma.agentTodo.create({ data: {
        agentId: agent.id, organizationId, teamId: team.id, principalUserId: otherUserId,
        activeRunId: fixture.run.id, threadId: otherThread.id, title: 'Not this person', status: 'running',
      } })
      await withRunExecutorFence(fixture.run.id, async () => {
        assert.equal((await claimRunForExecution(prisma, fixture.run.id)).claimed, true)
        assert.equal(await fixture.complete(), undefined)
      })
    } finally {
      await prisma.agentTodo.deleteMany({ where: { principalUserId: otherUserId } })
      await prisma.user.deleteMany({ where: { id: otherUserId } })
    }
  }))

runDatabaseTest('a continuation can reclaim unfinished work and persist the next step under its new run', async () =>
  withFixture(true, async (fixture) => {
    const { prisma, run, agent, thread, identity, organizationId } = fixture
    await withRunExecutorFence(run.id, async () => {
      assert.equal((await claimRunForExecution(prisma, run.id)).claimed, true)
      const todo = await fixture.start('Compare the remaining suppliers')
      await prisma.run.update({ where: { id: run.id }, data: { status: 'failed' } })
      await releaseAgentTodosForTerminalRun(prisma, run.id)
      const released = await prisma.agentTodo.findUniqueOrThrow({ where: { id: todo.id } })
      assert.equal(released.activeRunId, null)
      assert.equal(released.status, 'open')
      const resumedRun = await prisma.run.create({ data: {
        agentId: agent.id, threadId: thread.id, status: 'pending', continuationOfRunId: run.id,
      } })
      const resumedTask = await prisma.task.create({ data: {
        agentId: agent.id, organizationId, runId: resumedRun.id,
      } })
      await withRunExecutorFence(resumedRun.id, async () => {
        assert.equal((await claimRunForExecution(prisma, resumedRun.id)).claimed, true)
        const nextStep = { ...identity, actor: { id: agent.id, type: 'agent' as const },
          todoId: todo.id, key: todo.steps[0]!.key, requiredLiveRunId: resumedRun.id,
          status: 'completed' as const, note: 'Remaining sources checked.' }
        await assert.rejects(updateAgentTodoStep(prisma, nextStep), /not actively owned/)
        await startAgentTodoForRun(prisma, { ...identity, runId: resumedRun.id,
          threadId: thread.id, todoId: todo.id })
        await updateAgentTodoStep(prisma, nextStep)
        assert.equal(await fixture.complete({ run: resumedRun, task: resumedTask }), todo.id)
        const persisted = await prisma.agentTodo.findUniqueOrThrow({ where: { id: todo.id } })
        assert.equal(persisted.activeRunId, resumedRun.id)
        assert.equal(persisted.status, 'completed')
      })
    })
  }))

for (const finished of [false, true]) {
  runDatabaseTest(`terminal fallback ${finished ? 'prefers finished results over cancellation' : 'shows latest cancelled work'}`,
    async () => withFixture(false, async (fixture) => {
      await withRunExecutorFence(fixture.run.id, async () => {
        const { prisma, run, identity } = fixture
        assert.equal((await claimRunForExecution(prisma, run.id)).claimed, true)
        const earlier = await fixture.start('Initial supplier research')
        if (finished) await fixture.finish(earlier)
        else await cancelAgentTodo(prisma, { ...identity, todoId: earlier.id })
        const latest = await fixture.start('Supplier follow-up')
        await cancelAgentTodo(prisma, { ...identity, todoId: latest.id })
        await prisma.agentTodo.update({ where: { id: earlier.id }, data: {
          completedAt: finished ? new Date('2026-10-07T09:00:00Z') : null,
          updatedAt: new Date('2026-10-07T09:00:00Z'),
        } })
        await prisma.agentTodo.update({ where: { id: latest.id },
          data: { updatedAt: new Date('2026-10-07T10:00:00Z') } })
        assert.equal(await fixture.complete(), finished ? earlier.id : latest.id)
      })
    }))
}
