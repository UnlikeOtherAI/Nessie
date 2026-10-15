import assert from 'node:assert/strict'
import type { Run, LocalInferenceAttempt } from '@prisma/client'
import { z } from 'zod'
import { PersonalInferenceRunSnapshotSchema } from '@nessie/schemas'
import { GoalBudgetStateSchema, rootInferenceInvocationId } from '@nessie/team-admin'
import type { InstalledChatgptServer } from './chatgpt-installed-server.js'

/** Shared original-reservation and zero-fee evidence for human and scheduled roots. */
export const verifyInstalledAccounting = async (server: InstalledChatgptServer,
  current: { run: Run; attempts: LocalInferenceAttempt[] } | null, expected: 'confirmed' | 'unknown') => {
  const { prisma, publicScope: scope } = server
  if (!current || current.attempts.length === 0) return null
  if (expected === 'confirmed' && current.run.status !== 'completed') return null
  // Main + mandatory completion review are separately metered on this
  // fixture's same private source. A crashed main must have one attempt.
  assert.equal(current.attempts.length, expected === 'confirmed' ? 2 : 1)
  const pin = PersonalInferenceRunSnapshotSchema.parse(current.run.personalInferenceSnapshot)
  assert.equal(pin.personalAuthority.principal.ownerUserId, scope.ownerUserId)
  assert.equal(pin.personalAuthority.principal.teamId, scope.teamId)
  const root = await prisma.run.findUniqueOrThrow({ where: { id: pin.personalAuthority.rootRunId } })
  const reservations = GoalBudgetStateSchema.parse(root.goalBudgetState).reservations
  const ledger = await prisma.tokenLedgerEvent.findMany({ where: { runId: current.run.id } })
  let usageTokens = 0
  for (const attempt of current.attempts) {
    if (!attempt.acceptedAt || !attempt.resultDigest || !attempt.terminalAt) return null
    assert.equal(attempt.rootReservationRunId, pin.personalAuthority.rootRunId)
    assert.equal(attempt.rootReservationInvocationId, rootInferenceInvocationId(attempt.runId, attempt.invocationId))
    const reservation = reservations.find(item => item.invocationId === attempt.rootReservationInvocationId)
    if (!reservation || reservation.state !== expected) return null
    if (expected === 'confirmed') {
      const event = ledger.find(item => item.inferenceInvocationId === attempt.invocationId)
      if (!event) return null
      assert.equal(reservation.calls, 1)
      assert.ok(event.inputTokens !== null && event.outputTokens !== null)
      assert.equal(reservation.tokens, event.inputTokens! + event.outputTokens!)
      usageTokens += reservation.tokens!
    }
  }
  if (expected === 'confirmed') assert.equal(ledger.length, current.attempts.length)
  for (const event of ledger) {
    assert.equal(event.billingSource, 'personal_plan')
    assert.equal(event.provider, 'executor/chatgpt')
    const metadata = z.object({ nessieInferenceFee: z.literal(0) }).parse(event.metadata)
    assert.equal(metadata.nessieInferenceFee, 0)
    assert.equal(event.localInferenceHostId, pin.hostId)
    assert.equal(event.localInferenceBindingId, pin.bindingId)
    assert.ok(event.estimatedCostAmount === null || event.estimatedCostAmount.isZero())
  }
  if (expected === 'unknown') {
    // A signed original error receipt has an audit row with absent usage.
    // Unknown must never be transformed into measured zero or a new invocation.
    assert.equal(ledger.length, 1)
    const event = ledger[0]!
    assert.equal(event.inferenceInvocationId, current.attempts[0]!.invocationId)
    for (const value of [event.inputTokens, event.outputTokens, event.cachedInputTokens,
      event.cachedOutputTokens, event.cacheReadTokens, event.cacheWriteTokens, event.totalTokens,
      event.providerCostAmount, event.estimatedCostAmount]) assert.equal(value, null)
  }
  server.assertNoDeploymentCalls()
  return { ...current, attempt: current.attempts[0]!, reservationState: expected, usageTokens, ledger }
}
