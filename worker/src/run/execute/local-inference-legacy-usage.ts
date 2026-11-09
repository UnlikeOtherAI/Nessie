import { createHash } from 'node:crypto'
import type { LocalInferenceAttempt, RunInvocation, TokenLedgerEvent } from '@prisma/client'
import { GoalBudgetStateSchema } from '@nessie/team-admin'
import { LocalInferenceAttemptRequestSchema, LocalInferenceResultSchema } from '@nessie/schemas'
import { openLocalInferenceAttempt, type EncryptionKeyRingInput } from '@nessie/runtime'

type Ledger = Pick<TokenLedgerEvent, 'inferenceInvocationId' | 'provider' | 'model' | 'inputTokens' | 'outputTokens'>

/**
 * Old local calls used random promise IDs, so individual receipts cannot be paired retroactively.
 * A closed execution can instead prove complete aggregate coverage. Keep a conservative upper
 * bound on EACH old reservation, never guess a pairing or release an unknown call as unused.
 */
export const proveClosedLocalExecution = (input: {
  runId: string; bindingId: string; hostId: string; modelDigest: string; createdAt: Date;
  budget: unknown; attempts: LocalInferenceAttempt[]; invocations: RunInvocation[]; ledger: Ledger[];
  keyRing: EncryptionKeyRingInput;
}) => {
  const parsed = GoalBudgetStateSchema.safeParse(input.budget)
  if (!parsed.success) return null
  const budget = parsed.data
  const inference = budget.reservations.filter(row => row.invocationId.startsWith('inference:' + input.runId + ':'))
  const unknown = budget.reservations.filter(row => row.state === 'unknown' || row.state === 'reserved')
  const unknownInference = unknown.filter(row => inference.includes(row))
  if (!unknownInference.length || inference.length !== input.attempts.length || !input.attempts.length) return null
  const known = inference.filter(row => row.state === 'confirmed')
  if (known.length + unknownInference.length !== inference.length || known.length !== input.ledger.length) return null
  const receipts = input.invocations.filter(row => unknown.some(item => item.invocationId === row.id))
  if (receipts.length !== unknown.length || receipts.some(row => row.rootRunId !== input.runId
    || row.runId !== input.runId || row.state !== 'closed_unknown' || row.closedReason !== 'owner_lease_expired'
    || !row.executorToken || row.actualTokens !== null || row.actualCalls !== null
    || row.actualToolCalls !== null || row.actualActiveMs !== null
    || row.kind !== (inference.some(item => item.invocationId === row.id) ? 'inference' : 'tool'))) return null
  const fences = new Set(receipts.map(row => row.executorToken))
  if (fences.size !== 1) return null
  const fence = receipts[0]!.executorToken
  if (unknown.some(row => inference.includes(row)
    ? !row.unboundedTokens || !row.unboundedActiveMs || row.calls !== 1 || row.toolCalls !== 0
    : !row.invocationId.startsWith('tool:' + input.runId + ':') || !row.orchestration
      || row.calls !== 0 || row.tokens !== 0 || row.activeMs !== 0 || row.toolCalls !== 1)) return null
  if (budget.reservations.some(row => !inference.includes(row) && !unknown.includes(row)
    && row.state !== 'confirmed' && row.state !== 'unused')) return null
  const decoded = input.attempts.map(attempt => {
    if (attempt.state !== 'completed' || !attempt.acceptedAt || !attempt.terminalAt
      || !attempt.encryptedRequest || !attempt.encryptedResult || !attempt.resultDigest
      || attempt.runId !== input.runId || attempt.runFence !== fence || attempt.personalAuthority
      || attempt.rootReservationInvocationId || attempt.rootReservationRunId
      || attempt.bindingId !== input.bindingId || attempt.hostId !== input.hostId
      || attempt.modelDigest !== input.modelDigest) return null
    let request, result
    try {
      request = LocalInferenceAttemptRequestSchema.parse(
        openLocalInferenceAttempt(input.keyRing, attempt.encryptedRequest))
      result = LocalInferenceResultSchema.parse(openLocalInferenceAttempt(input.keyRing, attempt.encryptedResult))
    } catch { return null }
    if (request.attemptId !== attempt.id || request.invocationId !== attempt.invocationId
      || request.runId !== input.runId || request.runFence !== fence || request.bindingId !== input.bindingId
      || request.hostId !== input.hostId || request.modelDigest !== input.modelDigest || request.inferenceSource
      || result.modelDigest !== input.modelDigest || result.inferenceSource || result.remoteHost !== null
      || result.remoteModel !== null || result.usage.inputTokens === null || result.usage.outputTokens === null
      || result.generationMs === undefined || result.finishReason === 'error') return null
    return { attempt, request, result }
  })
  if (decoded.some(row => row === null)) return null
  const complete = decoded.filter(row => row !== null)
  if (new Set(complete.map(row => row.attempt.invocationId)).size !== complete.length) return null
  const ledgerIds = new Set(input.ledger.map(row => row.inferenceInvocationId))
  if (ledgerIds.size !== input.ledger.length || ledgerIds.has(null)) return null
  for (const ledger of input.ledger) {
    const receipt = complete.find(row => row.attempt.invocationId === ledger.inferenceInvocationId)
    if (!receipt || ledger.provider !== 'openai-compatible' || ledger.model !== receipt.request.modelName
      || ledger.inputTokens !== receipt.result.usage.inputTokens
      || ledger.outputTokens !== receipt.result.usage.outputTokens) return null
  }
  const knownTokens = input.ledger.reduce((sum, row) => sum + row.inputTokens! + row.outputTokens!, 0)
  if (known.reduce((sum, row) => sum + row.tokens, 0) !== knownTokens) return null
  const remaining = complete.filter(row => !ledgerIds.has(row.attempt.invocationId))
  if (remaining.length !== unknownInference.length) return null
  const tokens = Math.max(...remaining.map(row => row.result.usage.inputTokens! + row.result.usage.outputTokens!))
  const activeMs = Math.max(...complete.map(row => row.attempt.terminalAt!.getTime() - input.createdAt.getTime()))
  if (!Number.isSafeInteger(tokens) || tokens < 0 || !Number.isSafeInteger(activeMs) || activeMs < 0) return null
  const evidenceKey = createHash('sha256').update(JSON.stringify(complete.map(row =>
    [row.attempt.id, row.attempt.resultDigest]).sort((a, b) => a[0]!.localeCompare(b[0]!)))).digest('hex')
  const settlements = unknown.map(row => {
    row.state = 'confirmed'
    if (inference.includes(row)) {
      row.tokens = Math.max(row.tokens, tokens)
      row.activeMs = Math.max(row.activeMs, activeMs)
    }
    return { id: row.invocationId, tokens: row.tokens, calls: row.calls,
      toolCalls: row.toolCalls, activeMs: row.activeMs }
  })
  return { budget, evidenceKey, settlements }
}
