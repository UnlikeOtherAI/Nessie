import assert from 'node:assert/strict'
import type { PrismaClient } from '@prisma/client'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import type { triggerResourceApi } from './trigger-resource-api.js'

type SignedApi = Pick<Awaited<ReturnType<typeof triggerResourceApi>>, 'restart' | 'approve'>
type Entry = '16.01' | '16.02' | '16.03' | '17.01'

type ContinuationInput = {
  entry: Entry
  predecessorRunId: string
  api?: SignedApi
  approvalId?: string
  /** The coordinator can consume already produced worker jobs through the registered handlers. */
  consume?: () => Promise<void>
}

const pinFields = {
  contextStrategy: true, contextPolicyRevision: true, outcomeModelProvider: true, outcomeModel: true,
  organisationModelPin: true, modelSubscriptionId: true, modelSubscriptionEpoch: true,
  modelFundingVersion: true, modelSubscriptionModel: true, localInferenceBindingId: true,
  localInferenceBindingRevision: true, localInferenceHostId: true, localInferenceHostEpoch: true,
  localInferenceModelDigest: true, modelContextWindowTokens: true,
} as const

const runFields = {
  id: true, agentId: true, threadId: true, triggerMessageId: true, triggerDeliveryId: true,
  status: true, continuationOfRunId: true, restartOfRunId: true, principalUserId: true,
  goalOwnerKind: true, goalOwnerId: true, goalRevision: true, goalBudgetRootRunId: true,
  ...pinFields,
} as const
type ContinuationRun = import('@prisma/client').Prisma.RunGetPayload<{ select: typeof runFields }>
const modelPins = (run: ContinuationRun) => Object.fromEntries(
  (Object.keys(pinFields) as Array<keyof typeof pinFields>).map(key => [key, run[key]]),
)

const queuePrefix = { '16.01': 'run:restart:', '16.02': 'run:continue:', '16.03': 'run:approval:' } as const

/**
 * Follow the normal signed route or a successor produced by the actual worker.
 * A caller supplies the pre-existing admitted predecessor and does not write run,
 * checkpoint, approval, model pin, or queue rows through this adapter.
 */
export async function launchChatContinuation(prisma: PrismaClient, input: ContinuationInput) {
  const { entry, predecessorRunId, api, approvalId, consume } = input
  const predecessor = await prisma.run.findUniqueOrThrow({ where: { id: predecessorRunId }, select: runFields })
  assert.ok(predecessor.threadId && predecessor.triggerMessageId)
  const lineageWhere = entry === '16.01'
    ? { restartOfRunId: predecessorRunId } : { continuationOfRunId: predecessorRunId }

  const signed = await (async () => {
    if (entry !== '16.01' && entry !== '16.03') return null
    assert.ok(api, 'Signed product API required')
    assert.equal(await prisma.run.count({ where: lineageWhere }), 0, 'Signed ingress must create the successor')
    if (entry === '16.01') {
      const response = await api.restart(predecessorRunId)
      assert.equal(response.status, 201, response.body)
      const { run } = JSON.parse(response.body).data as { run: { id: string; restartOfRunId: string } }
      assert.equal(run.restartOfRunId, predecessorRunId)
      return { route: 'POST /api/v1/agents/runs/:runId/restart', requestId: response.requestId,
        principal: response.principal, teamId: response.team, status: response.status, successorId: run.id }
    }
    assert.ok(approvalId, 'Worker-produced approval required')
    const parked = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: approvalId },
      select: { runId: true, action: true, status: true } })
    assert.deepEqual(parked, { runId: predecessorRunId, action: 'tool.invoke', status: 'pending' })
    const response = await api.approve(approvalId)
    assert.equal(response.status, 200, response.body)
    const decision = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: approvalId },
      select: { status: true, resolverId: true, effectCompletedAt: true } })
    assert.equal(decision.status, 'approved')
    assert.equal(decision.resolverId, response.principal)
    return { route: 'POST /api/v1/workflows/approvals/:approvalId/resolve', requestId: response.requestId,
      principal: response.principal, teamId: response.team, status: response.status, approvalId,
      effectCompletedAt: decision.effectCompletedAt }
  })()

  await consume?.()
  const successors = await prisma.run.findMany({ where: lineageWhere, select: runFields, take: 2 })
  assert.equal(successors.length, 1, 'A single real continuation is required for this comparison')
  const successor = successors[0]!
  const runId = successor.id
  assert.equal(successor.threadId, predecessor.threadId)
  assert.equal(successor.agentId, predecessor.agentId)
  if (signed && 'successorId' in signed) assert.equal(runId, signed.successorId)

  const jobs = await prisma.queueJob.findMany({ where: { topic: 'run.execute',
    payload: { path: ['runId'], equals: runId } }, select: { id: true, idempotencyKey: true, payload: true }, take: 2 })
  assert.equal(jobs.length, 1)
  const job = jobs[0]!
  const payload = RunExecuteJobPayloadSchema.parse(job.payload)
  assert.equal(payload.runId, runId)
  assert.equal(payload.threadId, successor.threadId)
  assert.equal(payload.agentId, successor.agentId)
  assert.equal(payload.messageId, successor.triggerMessageId)
  assert.equal(payload.actorContext.actor.actorType, 'user', 'Only the registered human inherited-run fixture is supported')
  if (signed) {
    assert.equal(typeof signed.requestId, 'string')
    assert.equal(signed.teamId, payload.actorContext.tenant.teamId)
  }

  const receipt = await prisma.independentRunAdmissionReceipt.findUniqueOrThrow({ where: { runId },
    select: { verified: true, nestedLineage: true, triggerDeliveryIds: true } })
  assert.ok(receipt.verified && receipt.nestedLineage)
  const { rootDeliveryId, parentRunId, responsibleSubject } = receipt.nestedLineage as {
    rootDeliveryId?: string; parentRunId?: string; responsibleSubject?: string
  }
  assert.ok(rootDeliveryId && responsibleSubject)
  assert.ok(receipt.triggerDeliveryIds.includes(rootDeliveryId))
  const predecessorProof = await prisma.independentRunAdmissionReceipt.findUniqueOrThrow({
    where: { runId: predecessorRunId }, select: { verified: true, nestedLineage: true },
  })
  const retained = predecessorProof.nestedLineage as { rootDeliveryId?: string } | null
  assert.ok(predecessorProof.verified)
  assert.equal(rootDeliveryId, retained?.rootDeliveryId ?? predecessor.triggerDeliveryId)

  const checkpoint = await prisma.runCheckpoint.findUnique({ where: { runId: predecessorRunId },
    select: { id: true, reason: true, consumedByRunId: true } })
  if (entry === '17.01') {
    assert.ok(successor.goalOwnerKind && successor.goalOwnerId && successor.goalRevision && successor.goalBudgetRootRunId)
    assert.equal(successor.goalOwnerId, predecessor.goalOwnerId)
    assert.equal(successor.goalOwnerKind, predecessor.goalOwnerKind)
    assert.equal(successor.goalRevision, predecessor.goalRevision)
    assert.equal(successor.goalBudgetRootRunId, predecessor.goalBudgetRootRunId)
    assert.ok(job.idempotencyKey?.startsWith(
      `goal:${successor.goalOwnerKind}:${successor.goalOwnerId}:${successor.goalRevision}:`))
    assert.ok(predecessor.outcomeModel || predecessor.organisationModelPin || predecessor.localInferenceModelDigest,
      'An actual admitted model pin is required')
    assert.deepEqual(modelPins(successor), modelPins(predecessor))
  } else {
    assert.equal(job.idempotencyKey, queuePrefix[entry] + runId)
  }

  let continuationEvent: { id: string; eventType: string } | null = null
  if (entry === '16.02' || entry === '16.03') {
    assert.equal(checkpoint?.consumedByRunId, runId)
    const event = await prisma.taskEvent.findFirstOrThrow({ where: { taskId: payload.taskId, eventType: 'run.continued',
      AND: [
        { payload: { path: ['runId'], equals: runId } },
        { payload: { path: ['continuationOfRunId'], equals: predecessorRunId } },
        { payload: { path: ['fromCheckpointId'], equals: checkpoint!.id } },
        { payload: { path: ['auto'], equals: entry === '16.02' } },
        ...(entry === '16.03' ? [{ payload: { path: ['fromApprovalId'], equals: approvalId! } }] : []),
      ],
    }, select: { id: true, eventType: true } })
    continuationEvent = event
    if (entry === '16.03') assert.equal(payload.actorContext.approval?.approvalId, approvalId)
  }

  return { predecessorRunId, runId, queueJobId: job.id, evidence: { entry, signed, checkpoint, continuationEvent,
    predecessor, successor, receipt, predecessorProof, parentRunId, queueKey: job.idempotencyKey,
    execution: { principal: payload.actorContext.actor.actorId, teamId: payload.actorContext.tenant.teamId,
      taskId: payload.taskId, interactive: payload.interactive } } }
}