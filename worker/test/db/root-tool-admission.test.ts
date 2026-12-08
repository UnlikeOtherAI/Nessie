import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { GoalBudgetError, initialGoalBudget, reserveRootInference, settleRootInference } from '@nessie/team-admin'
import { runDatabaseTest } from './support.js'
import { runRootBudgetedTool } from '../../src/run/execute/root-tool-admission.js'
import { meterDelegationInlineTool } from '../../src/run/delegation/inference.js'
import { reserveChildInferenceAfterSibling } from '../../src/run/execute/root-budget-retry.js'
import { RunInterruption } from '../../src/run/execute/run-control.js'
import { EXECUTOR_ERROR_CODES, ExecutorError } from '@nessie/executor-manage'
import { createExecutorCommandDispatch } from '../../src/run/executor-command-dispatch.js'

runDatabaseTest('tool active time is settled once, replay cannot execute and abort retains liability', async () => {
  const prisma = new PrismaClient()
  let organizationId: string | null = null
  try {
    const org = await prisma.organization.create({ data: { name: `tool-time-${randomUUID()}` } })
    organizationId = org.id
    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'time' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'time' } })
    const channel = await prisma.channel.create({ data: { organizationId: org.id, projectId: project.id,
      teamId: team.id, label: 'time', slug: randomUUID() } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id } })
    const agent = await prisma.agent.create({ data: { organizationId: org.id, name: 'time' } })
    const root = await prisma.run.create({ data: { threadId: thread.id, agentId: agent.id,
      status: 'completed', goalBudgetState: initialGoalBudget() } })
    const input = { rootRunId: root.id, runId: root.id, toolCallId: 'measured', activeMs: 1000 }
    const reservations = async () => (await prisma.run.findUniqueOrThrow({ where: { id: root.id } })).goalBudgetState as unknown as {
      reservations: Array<{ invocationId: string; state: string; activeMs: number; toolCalls: number }>
    }
    const reservationFor = (snapshot: Awaited<ReturnType<typeof reservations>>, toolCallId: string) =>
      snapshot.reservations.find(row => row.invocationId === `tool:${root.id}:${toolCallId}`)
    const value = await runRootBudgetedTool(prisma, input, async (_signal, expiry) => {
      assert(expiry && expiry.getTime() > Date.now())
      await new Promise(resolve => setTimeout(resolve, 5))
      return 'known'
    })
    assert.equal(value, 'known')
    let state = await reservations()
    assert.equal(reservationFor(state, 'measured')?.state, 'confirmed')
    assert(Number(reservationFor(state, 'measured')?.activeMs) >= 1)
    await assert.rejects(runRootBudgetedTool(prisma, input, () => {
      assert.fail('reservation identity is not a cached effect receipt')
    }), /NOT known whether it took effect/)
    const refusedClient = { $transaction: async () => {
      throw new ExecutorError(EXECUTOR_ERROR_CODES.BINDING_FENCED, 'Revoked before dispatch')
    } } as unknown as PrismaClient
    const dispatch = createExecutorCommandDispatch({ prisma: refusedClient, agentId: agent.id, runId: root.id,
      encryptionSecret: 'fixture', recordHostOutput: () => undefined, recordIdByProviderCall: new Map() })
    const refused = await runRootBudgetedTool(prisma, { ...input, toolCallId: 'refused-before-dispatch' }, () =>
      dispatch({ bindingId: 'unused', codingSessionsServer: 'coding-sessions', operationKey: 'mcp.call',
        sessionId: null, sessionProfile: null }, 'terminal_session_read', {}, 'refused-before-dispatch'))
    assert.equal(refused.kind, 'result')
    assert((await reservations()).reservations.every(row => row.state === 'confirmed'))
    await runRootBudgetedTool(prisma, { ...input, toolCallId: 'outer', orchestration: true }, () => Promise.resolve('nested'))
    state = await reservations()
    assert.equal(reservationFor(state, 'outer')?.activeMs, 0, 'nested work is charged at its actual boundary')
    await assert.rejects(runRootBudgetedTool(prisma, { ...input, toolCallId: 'denied-child', orchestration: true },
      () => Promise.reject(new GoalBudgetError('GOAL_CHILD_CAPACITY', 'No child inference was dispatched'))),
    { code: 'GOAL_CHILD_CAPACITY' })
    state = await reservations()
    assert.equal(reservationFor(state, 'denied-child')?.state, 'confirmed', 'the entered outer call spent one known tool call')
    assert.equal(reservationFor(state, 'denied-child')?.activeMs, 0)
    await assert.rejects(runRootBudgetedTool(prisma, { ...input, toolCallId: 'timeout', activeMs: 5 }, signal =>
      new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))), /limit reached/)
    state = await reservations()
    assert.equal(reservationFor(state, 'timeout')?.state, 'unknown')
    assert.equal(await runRootBudgetedTool(prisma, { ...input, toolCallId: 'after-unknown' },
      () => Promise.resolve('admitted')), 'admitted', 'unknown liability is metering, never a refusal')
    state = await reservations()
    assert.equal(reservationFor(state, 'timeout')?.state, 'unknown', 'the unknown call keeps its liability')
    const secondRoot = await prisma.run.create({ data: { threadId: thread.id, agentId: agent.id,
      status: 'completed', goalBudgetState: initialGoalBudget() } })
    const childId = randomUUID()
    await assert.rejects(runRootBudgetedTool(prisma, { rootRunId: secondRoot.id, runId: secondRoot.id,
      toolCallId: 'unknown-child', orchestration: true }, async () => {
      await reserveRootInference(prisma, { rootRunId: secondRoot.id, invocationId: childId,
        inputTokens: 1, maxOutputTokens: 10, activeMs: 1000, child: true })
      await settleRootInference(prisma, { rootRunId: secondRoot.id, invocationId: childId, status: 'unknown' })
      throw new Error('Provider result never confirmed')
    }), /Provider result never confirmed/)
    const secondState = (await prisma.run.findUniqueOrThrow({ where: { id: secondRoot.id } })).goalBudgetState as unknown as {
      reservations: Array<{ state: string; invocationId: string; toolCalls: number }>
    }
    assert.equal(secondState.reservations.find(row => row.invocationId === 'tool:' + secondRoot.id + ':unknown-child')?.state,
      'confirmed')
    assert.equal(secondState.reservations.find(row => row.invocationId === childId)?.state, 'unknown')
    const afterUnknown = await reserveRootInference(prisma, { rootRunId: secondRoot.id, invocationId: randomUUID(),
      inputTokens: 1, maxOutputTokens: 10, activeMs: 1000, child: true })
    assert.equal(afterUnknown.maxOutputTokens, 10, 'an unknown child inference never refuses the next one')
    const siblingRoot = await prisma.run.create({ data: { threadId: thread.id, agentId: agent.id,
      status: 'completed', goalBudgetState: initialGoalBudget({ maxTokens: 100, maxCalls: 10,
        maxToolCalls: 10, maxActiveMs: 10000, maxWallMs: 100000 }) } })
    const completed = await Promise.all(['a', 'b', 'c'].map((name) => runRootBudgetedTool(prisma, {
      rootRunId: siblingRoot.id, runId: siblingRoot.id, toolCallId: `delegate-${name}`, orchestration: true,
    }, async (signal) => {
      const invocationId = randomUUID()
      await reserveChildInferenceAfterSibling(prisma, { rootRunId: siblingRoot.id, invocationId,
        inputTokens: 20, maxOutputTokens: 50, activeMs: 1000, child: true }, signal, 5000)
      await new Promise(resolve => setTimeout(resolve, 30))
      await settleRootInference(prisma, { rootRunId: siblingRoot.id, invocationId,
        status: 'confirmed', inputTokens: 20, outputTokens: 5, activeMs: 30 })
      return name
    })))
    assert.deepEqual(completed, ['a', 'b', 'c'])
    const siblingState = (await prisma.run.findUniqueOrThrow({ where: { id: siblingRoot.id } }))
      .goalBudgetState as unknown as { reservations: Array<{ state: string; toolCalls: number; tokens: number }> }
    assert.equal(siblingState.reservations.length, 6)
    assert(siblingState.reservations.every(row => row.state === 'confirmed'))
    assert.equal(siblingState.reservations.reduce((sum, row) => sum + row.toolCalls, 0), 3)
    assert.equal(siblingState.reservations.reduce((sum, row) => sum + row.tokens, 0), 75)
  } finally {
    try {
      if (organizationId) await prisma.organization.delete({ where: { id: organizationId } })
    } finally { await prisma.$disconnect() }
  }
})

runDatabaseTest('a call the person stopped or paused closes its time, so the Continue can still spend', async () => {
  const prisma = new PrismaClient()
  let organizationId: string | null = null
  try {
    const org = await prisma.organization.create({ data: { name: `tool-interrupt-${randomUUID()}` } })
    organizationId = org.id
    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'interrupt' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'interrupt' } })
    const channel = await prisma.channel.create({ data: { organizationId: org.id, projectId: project.id,
      teamId: team.id, label: 'interrupt', slug: randomUUID() } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id } })
    const agent = await prisma.agent.create({ data: { organizationId: org.id, name: 'interrupt' } })
    const root = await prisma.run.create({ data: { threadId: thread.id, agentId: agent.id,
      status: 'running', goalBudgetState: initialGoalBudget() } })
    for (const kind of ['pause', 'stop'] as const) {
      const control = new AbortController()
      const hung = runRootBudgetedTool(prisma, { rootRunId: root.id, runId: root.id, toolCallId: `hung-${kind}`,
        signal: control.signal }, () => new Promise<never>(() => undefined))
      await new Promise(resolve => setTimeout(resolve, 20))
      const interruption = new RunInterruption(kind)
      control.abort(interruption)
      await assert.rejects(hung, error => error === interruption)
      const pendingWatch = new AbortController()
      await assert.rejects(runRootBudgetedTool(prisma, {
        rootRunId: root.id, runId: root.id, toolCallId: `receipt-${kind}`, signal: pendingWatch.signal,
      }, async () => { throw new RunInterruption(kind) }), error => error instanceof RunInterruption)
      assert.equal(pendingWatch.signal.aborted, false, 'the receipt can beat the watch tick')
    }
    const state = (await prisma.run.findUniqueOrThrow({ where: { id: root.id } })).goalBudgetState as unknown as {
      reservations: Array<{ state: string }>
    }
    assert.deepEqual(state.reservations.map(row => row.state), ['confirmed', 'confirmed', 'confirmed', 'confirmed'],
      'an interruption is a known end, not an unknown outcome that refuses all later spending')
    assert.equal(await runRootBudgetedTool(prisma, { rootRunId: root.id, runId: root.id, toolCallId: 'continued' },
      async () => 'continued'), 'continued')
    await reserveRootInference(prisma, { rootRunId: root.id, invocationId: randomUUID(), inputTokens: 1,
      maxOutputTokens: 10 })
  } finally {
    try {
      if (organizationId) await prisma.organization.delete({ where: { id: organizationId } })
    } finally { await prisma.$disconnect() }
  }
})

runDatabaseTest('a failed built-in read settles its known usage and leaves the run able to continue', async () => {
  const prisma = new PrismaClient()
  let organizationId: string | undefined
  try {
    const org = await prisma.organization.create({ data: { name: `tool-read-failure-${randomUUID()}` } })
    organizationId = org.id
    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'read-failure' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'read-failure' } })
    const channel = await prisma.channel.create({ data: { organizationId: org.id, projectId: project.id,
      teamId: team.id, label: 'read-failure', slug: randomUUID() } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id } })
    const agent = await prisma.agent.create({ data: { organizationId: org.id, name: 'read-failure' } })
    const root = await prisma.run.create({ data: { threadId: thread.id, agentId: agent.id,
      status: 'running', goalBudgetState: initialGoalBudget() } })
    const failure = new Error('working-context page unavailable')
    await assert.rejects(runRootBudgetedTool(prisma, { rootRunId: root.id, runId: root.id,
      toolCallId: 'context-view', toolName: 'context_view', knownUsageOnFailure: true },
    async () => { throw failure }), error => error === failure)
    const state = (await prisma.run.findUniqueOrThrow({ where: { id: root.id } })).goalBudgetState as unknown as {
      reservations: Array<{ invocationId: string; state: string; toolCalls: number }>
    }
    const read = state.reservations.find(row => row.invocationId === `tool:${root.id}:context-view`)
    assert.equal(read?.state, 'confirmed', 'a failed read cost one known call, not an unknown liability')
    // A capability worker's own context_view read follows the same rule (8 December 2026 failures).
    await assert.rejects(meterDelegationInlineTool(prisma, { agentId: agent.id, runId: root.id,
      name: 'context_view', inputSummary: 'Inline worker tool', knownUsageOnFailure: true },
    async () => { throw failure }), error => error === failure)
    const inline = await prisma.toolCall.findFirstOrThrow({ where: { runId: root.id, toolName: 'context_view' } })
    assert.equal(inline.success, false)
    const afterInline = (await prisma.run.findUniqueOrThrow({ where: { id: root.id } }))
      .goalBudgetState as unknown as typeof state
    assert.equal(afterInline.reservations.find(row => row.invocationId === `tool:${root.id}:${inline.id}`)?.state,
      'confirmed', "an inline worker's failed read is known usage too")
    assert.equal(await runRootBudgetedTool(prisma, { rootRunId: root.id, runId: root.id, toolCallId: 'next' },
      async () => 'next'), 'next')
    await reserveRootInference(prisma, { rootRunId: root.id, invocationId: randomUUID(), inputTokens: 1,
      maxOutputTokens: 10 })
  } finally {
    try {
      if (organizationId) await prisma.organization.delete({ where: { id: organizationId } })
    } finally { await prisma.$disconnect() }
  }
})
