import { randomUUID } from 'node:crypto'
import type { LocalInferenceAttempt, RunInvocation } from '@prisma/client'
import { sealLocalInferenceAttempt } from '@nessie/runtime'
import { LocalInferenceAttemptRequestSchema, type LocalInferenceResult } from '@nessie/schemas'
import { initialGoalBudget } from '@nessie/team-admin'

export const closedLocalExecutionFixture = (options: { runId?: string } = {}) => {
  const runId = options.runId ?? randomUUID(), bindingId = randomUUID(), hostId = randomUUID(), fence = randomUUID()
  const modelDigest = 'a'.repeat(64), createdAt = new Date('2026-11-09T20:00:00Z')
  const keyRing = { activeVersion: 'fixture', keys: { fixture: 'fixture-secret' } }
  const budget = initialGoalBudget()
  const attempts: LocalInferenceAttempt[] = []
  const invocations: RunInvocation[] = []
  for (let index = 0; index < 3; index++) {
    const id = randomUUID(), invocationId = randomUUID()
    const request = LocalInferenceAttemptRequestSchema.parse({ attemptId: id, invocationId,
      bindingId, bindingRevision: 1, hostId, hostEpoch: 1, runId, runFence: fence,
      modelDigest, modelName: 'fixture:local', numCtx: 8192, protocolVersion: 1,
      messages: [{ role: 'user', content: 'Zkontroluj příchozí poštu, pls.' }], tools: [],
      deadlineAt: '2026-11-10T20:00:00Z' })
    const result: LocalInferenceResult = { content: 'Completed', finishReason: 'stop', modelDigest,
      remoteHost: null, remoteModel: null, generationMs: 25, toolCalls: [],
      usage: { inputTokens: 10 + index * 10, outputTokens: 5 },
      capability: { discoveredAt: createdAt.toISOString(), model: request.modelName, provider: 'local_device',
        source: 'live', structuredOutputMode: 'text-only', supportsChat: true, supportsEmbeddings: false,
        supportsModelDiscovery: true, supportsStreaming: true, supportsVision: false,
        systemPromptMode: 'native', toolCallingMode: 'disabled', toolResultMode: 'native-tool-message',
        usageReporting: { inputTokens: true, outputTokens: true, cachedInputTokens: false,
          cachedOutputTokens: false, cacheReadTokens: false, cacheWriteTokens: false, providerReportedCost: false } } }
    attempts.push({ id, invocationId, runId, bindingId, hostId, modelDigest, runFence: fence,
      organizationId: randomUUID(), hostEpoch: 1, dispatchFence: 1, requestDigest: 'c'.repeat(64),
      deadlineAt: new Date(request.deadlineAt), leaseExpiresAt: null, leasedAt: createdAt, firstFrameAt: null,
      createdAt, updatedAt: createdAt, failureReason: null, inferenceSource: null,
      personalDelegationSnapshot: null, personalInputAuthority: null, boardResearchInputAuthority: null,
      personalTransportReleasedAt: null,
      personalProviderTerminatedAt: null, pollRequestId: null, resourceAdmissionId: null,
      state: 'completed', acceptedAt: createdAt, terminalAt: new Date(createdAt.getTime() + 100 + index),
      encryptedRequest: Uint8Array.from(sealLocalInferenceAttempt(keyRing, request)),
      encryptedResult: Uint8Array.from(sealLocalInferenceAttempt(keyRing, result)),
      resultDigest: String(index).repeat(64),
      personalAuthority: null, rootReservationRunId: null, rootReservationInvocationId: null,
    })
    const reservationId = `inference:${runId}:${randomUUID()}`
    budget.reservations.push({ invocationId: reservationId, state: index ? 'unknown' : 'confirmed',
      tokens: index ? index * 100 : 15, calls: 1, toolCalls: 0, activeMs: index ? 0 : 50,
      unboundedTokens: true, unboundedActiveMs: true })
    if (index) invocations.push({ id: reservationId, rootRunId: runId, runId, executorToken: fence,
      kind: 'inference', state: 'closed_unknown', closedReason: 'owner_lease_expired',
      reservedTokens: null, reservedCalls: 1, reservedToolCalls: 0, reservedActiveMs: null, orchestration: false,
      evidenceKind: null, evidenceKey: null, reconcileAfter: null,
      createdAt, settledAt: createdAt, updatedAt: createdAt,
      actualTokens: null, actualCalls: null, actualToolCalls: null, actualActiveMs: null,
    })
  }
  const toolId = `tool:${runId}:helper`
  budget.reservations.push({ invocationId: toolId, state: 'unknown', calls: 0, tokens: 0,
    activeMs: 0, toolCalls: 1, orchestration: true })
  invocations.push({ ...invocations[0]!, id: toolId, kind: 'tool', orchestration: true,
    reservedCalls: 0, reservedToolCalls: 1 })
  const ledger = [{ inferenceInvocationId: attempts[0]!.invocationId, provider: 'openai-compatible',
    model: 'fixture:local', inputTokens: 10, outputTokens: 5 }]
  return { runId, bindingId, hostId, modelDigest, createdAt, budget, attempts, invocations, ledger, keyRing }
}
