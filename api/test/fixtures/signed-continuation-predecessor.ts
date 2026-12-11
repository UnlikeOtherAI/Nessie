import assert from 'node:assert/strict'
import type { PrismaClient } from '@prisma/client'
import { MockScenarioSchema, type MockScenario } from '@nessie/mock-llm'
import type { ProviderMessage } from '@nessie/runtime'
import { GoalViewSchema, RunExecuteJobPayloadSchema, RUN_AUTO_CONTINUATION_TOPIC } from '@nessie/schemas'
import { GOAL_DISPATCH_TOPIC } from '@nessie/team-admin'

type Scenario = (messages: ProviderMessage[]) => MockScenario
type SignedGoalResponse = {
  status: number
  body: string
  requestId: string
  principal: string
  team: string
}

type Input = {
  entry: '16.02' | '16.03' | '17.01'
  predecessorRunId: string
  resourceQuery: string
  /** Execute a real queue job and invoke observe when that exact run emits stream.start. */
  runQueued: (runId: string, scenario: Scenario, observe?: () => Promise<void>) => Promise<unknown>
  /** The coordinator supplies an actual context/output-admission stop script for its model fixture. */
  budgetStopScenario?: Scenario
  /** Fresh signed private Trigger run. Compare stop controls with a separate length probe. */
  automaticControl?: 'stop' | 'length'
  /** Signed POST /api/goals in this predecessor's human session. */
  createGoal?: (runId: string) => Promise<SignedGoalResponse>
}

const searchScenario = (query: string, approval: boolean) => MockScenarioSchema.parse({
  name: approval ? 'permission-predecessor-approval' : 'permission-predecessor-goal',
  turns: [
    { toolCalls: [{ toolName: 'tool_catalog', arguments: { action: 'load', operationIds: ['kb_search'] } }] },
    { toolCalls: [{ toolName: 'kb_search', arguments: { query } }] },
    ...Array.from({ length: 8 }, () => ({ text: 'Synthetic predecessor search turn settled.' })),
  ],
})

/** Only product execution may produce the checkpoint, parked approval, or Goal dispatch. */
export async function prepareContinuationPredecessor(prisma: PrismaClient, input: Input) {
  assert.equal(Reflect.get(globalThis, Symbol.for('nessie.test.loopbackOnly')), true)
  const { entry, predecessorRunId, resourceQuery, runQueued, createGoal, budgetStopScenario } = input
  const predecessor = await prisma.run.findUniqueOrThrow({ where: { id: predecessorRunId },
    select: { id: true, threadId: true, agentId: true, status: true, goalOwnerId: true,
      triggerDelivery: { select: { source: true, status: true, trigger: { select: { type: true } } } } } })
  assert.equal(predecessor.status, 'pending')
  const sourceJob = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute',
    payload: { path: ['runId'], equals: predecessorRunId } }, select: { id: true, payload: true } })
  const source = RunExecuteJobPayloadSchema.parse(sourceJob.payload)
  assert.equal(source.actorContext.actor.actorType, 'user')
  assert.equal(source.threadId, predecessor.threadId)
  assert.equal(source.agentId, predecessor.agentId)
  const principal = source.actorContext.actor.actorId
  const { organizationId, teamId } = source.actorContext.tenant
  assert.ok(teamId)
  const initialEvidence = { entry, predecessorRunId, predecessorQueueJobId: sourceJob.id, principal, teamId }

  if (entry === '16.02') {
    assert.notEqual(source.interactive, true)
    assert.equal(predecessor.goalOwnerId, null)
    assert.deepEqual(predecessor.triggerDelivery, { source: 'manual', status: 'delivered', trigger: { type: 'manual' } })
    if (!budgetStopScenario) {
      const reason = 'The full worker does not supply a hard output target to the loop token-stop predicate.'
      if (!input.automaticControl) return { kind: 'open' as const, reason, evidence: initialEvidence }
      const finish = input.automaticControl
      const scenario = searchScenario(resourceQuery, false)
      for (const turn of scenario.turns) {
        if ('text' in turn && turn.text) {
          turn.finishReason = finish
          turn.usage = { outputTokens: finish === 'length' ? 128 : 16 }
        }
      }
      await runQueued(predecessorRunId, () => scenario)
      const run = await prisma.run.findUniqueOrThrow({ where: { id: predecessorRunId },
        select: { status: true, finishedAt: true } })
      const successfulSearches = await prisma.toolCall.count({
        where: { runId: predecessorRunId, toolName: 'kb_search', success: true },
      })
      const checkpoint = await prisma.runCheckpoint.findUnique({ where: { runId: predecessorRunId },
        select: { id: true, reason: true, consumedByRunId: true } })
      const automaticJobs = await prisma.queueJob.count({ where: { topic: RUN_AUTO_CONTINUATION_TOPIC,
        payload: { path: ['stoppedRun', 'id'], equals: predecessorRunId } } })
      assert.ok(successfulSearches > 0, 'The private Trigger control must execute the resource tool')
      assert.ok(run.finishedAt)
      if (finish === 'stop') assert.equal(run.status, 'completed')
      assert.ok(checkpoint?.reason !== 'token_limit')
      assert.equal(automaticJobs, 0)
      return { kind: 'open' as const, reason,
        evidence: { ...initialEvidence, finish, run, successfulSearches, checkpoint, automaticJobs } }
    }
    await runQueued(predecessorRunId, budgetStopScenario)
    const checkpoint = await prisma.runCheckpoint.findUnique({ where: { runId: predecessorRunId },
      select: { id: true, reason: true, consumedByRunId: true } })
    if (!checkpoint || checkpoint.reason !== 'token_limit') return { kind: 'open' as const,
      reason: 'The real worker did not record a token-limit checkpoint.', evidence: { ...initialEvidence, checkpoint } }
    const successfulTools = await prisma.toolCall.count({ where: { runId: predecessorRunId, success: true } })
    assert.ok(successfulTools > 0, 'An automatic continuation must follow real progress')
    const deferredJob = checkpoint.consumedByRunId ? null : await prisma.queueJob.findFirst({
      where: { topic: RUN_AUTO_CONTINUATION_TOPIC, payload: { path: ['checkpointId'], equals: checkpoint.id } },
      select: { id: true },
    })
    if (!checkpoint.consumedByRunId && !deferredJob) return { kind: 'open' as const,
      reason: 'No automatic continuation or deferred worker job was observed.',
      evidence: { ...initialEvidence, checkpoint } }
    return { kind: 'prepared' as const, predecessorRunId,
      evidence: { ...initialEvidence, checkpoint, successfulTools, deferredJob } }
  }

  assert.equal(source.interactive, true)
  const scripted = searchScenario(resourceQuery, entry === '16.03')
  if (entry === '16.03') {
    // Add a restriction only for the synthetic requester, leaving the underlying resource permissions in place.
    const rule = await prisma.policyRule.create({ data: {
      organizationId, createdBy: principal, scope: 'tool', scopeId: 'kb_search',
      resourceType: 'tool', action: 'invoke', effect: 'allow', priority: 1,
      conditions: { approvalActionType: 'tool.invoke', requiresApproval: true },
      bindings: { create: { actorType: 'user', actorId: principal } },
    }, select: { id: true } })
    await runQueued(predecessorRunId, () => scripted)
    const parked = await prisma.run.findUniqueOrThrow({ where: { id: predecessorRunId }, select: { status: true } })
    assert.equal(parked.status, 'waiting_approval')
    const approvals = await prisma.approvalRequest.findMany({ where: {
      runId: predecessorRunId, status: 'pending', action: 'tool.invoke', toolName: 'kb_search',
    }, select: { id: true, requesterId: true, status: true, argsHash: true }, take: 2 })
    assert.equal(approvals.length, 1)
    const approval = approvals[0]!
    assert.ok(approval.argsHash)
    const checkpoint = await prisma.runCheckpoint.findUniqueOrThrow({ where: { runId: predecessorRunId },
      select: { id: true, reason: true, consumedByRunId: true } })
    assert.equal(checkpoint.consumedByRunId, null)
    return { kind: 'prepared' as const, predecessorRunId, approvalId: approval.id,
      evidence: { ...initialEvidence, rule, approval, checkpoint } }
  }

  assert.ok(createGoal, 'A signed Goal API callback is required')
  const ingress: { receipt?: Omit<SignedGoalResponse, 'body'>; ownerId?: string; revision?: number } = {}
  await runQueued(predecessorRunId, () => scripted, async () => {
    assert.equal(ingress.receipt, undefined)
    const live = await prisma.run.findUniqueOrThrow({ where: { id: predecessorRunId },
      select: { status: true, startedAt: true, goalBudgetState: true } })
    assert.ok(live.status === 'running' && live.startedAt && live.goalBudgetState)
    const { status, body, requestId, principal: signedPrincipal, team } = await createGoal(predecessorRunId)
    assert.equal(status, 200, body)
    assert.ok(requestId)
    assert.equal(signedPrincipal, principal)
    assert.equal(team, teamId)
    const created = GoalViewSchema.parse(JSON.parse(body).data)
    ingress.ownerId = created.owner.id
    ingress.revision = created.revision
    ingress.receipt = { status, requestId, principal: signedPrincipal, team }
  })
  assert.ok(ingress.receipt, 'The worker must call the Goal API hook at stream.start')
  const goal = await prisma.run.findUniqueOrThrow({ where: { id: predecessorRunId },
    select: { goalOwnerId: true, goalOwnerKind: true, goalRevision: true, goalBudgetRootRunId: true } })
  assert.ok(goal.goalOwnerId && goal.goalOwnerKind && goal.goalRevision)
  assert.equal(goal.goalBudgetRootRunId, predecessorRunId)
  assert.equal(goal.goalOwnerId, ingress.ownerId)
  assert.equal(goal.goalRevision, ingress.revision)
  const dispatch = await prisma.queueJob.findFirst({
    where: { topic: GOAL_DISPATCH_TOPIC, AND: [
      { payload: { path: ['sourceRunId'], equals: predecessorRunId } },
      { payload: { path: ['owner', 'id'], equals: goal.goalOwnerId } },
    ] }, select: { id: true },
  })
  // A worker pump may still owe the registered completion follow-up before Goal dispatch.
  return { kind: 'prepared' as const, predecessorRunId,
    evidence: { ...initialEvidence, signedGoal: { route: 'POST /api/goals', ...ingress.receipt }, goal, dispatch } }
}