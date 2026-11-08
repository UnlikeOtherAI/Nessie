import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { FinanceNativeAgentReadSchema, FinanceNativeAgentRecoverSchema } from '../finance-native-agent.js'
import { FinanceNativeSourceSchema, financeNativeOperationRequirement } from '../finance-native-source.js'

const id = randomUUID()
test('fresh native reads accept exact immutable references and refuse receipt/authority substitution', () => {
  const query = { kind: 'issuer_configuration', ledgerId: id, issuerId: id, version: 1 }
  assert.equal(FinanceNativeAgentReadSchema.safeParse(query).success, true)
  for (const extra of [{ sourceDelivery: {} }, { admissionId: id }, { authority: true }, { toolId: 'other' }])
    assert.equal(FinanceNativeAgentReadSchema.safeParse({ ...query, ...extra }).success, false)
  for (const kind of ['file', 'balance', 'schedule', 'draft', 'current_issuer', 'ledger_snapshot'])
    assert.equal(FinanceNativeAgentReadSchema.safeParse({ ...query, kind }).success, false)
  assert.equal(FinanceNativeAgentReadSchema.safeParse({ ...query, version: undefined }).success, false)
  assert.equal(FinanceNativeAgentRecoverSchema.safeParse({ ledgerId: id, key: id, action: 'invoice.issue' }).success, true)
  assert.equal(FinanceNativeAgentRecoverSchema.safeParse({ ledgerId: id, key: id,
    action: 'invoice.issue', command: {} }).success, false)
})

test('committed source binds every receipt identity field and the original action without a view prerequisite', () => {
  const requirement = financeNativeOperationRequirement('invoice.issue')
  assert.deepEqual(requirement, { resourceType: 'finance_invoice', action: 'create' })
  const source = { contractVersion: 1, admissionId: id,
    binding: { organizationId: id, teamId: id, sponsorUserId: 'human', runId: id, agentId: id,
      toolId: 'finance_native_issue', original: { actor: { actorType: 'agent', actorId: id },
        tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'original', effectiveUserId: 'human' } },
      destination: { kind: 'run_context', channelId: id, threadId: id } }, requirement,
    evidence: { kind: 'operation_receipt', ledgerId: id, key: id, action: 'invoice.issue', access: 'original_action',
      receipt: { contractVersion: 1, id, ledgerId: id, key: id, action: 'invoice.issue', inputHash: 'a'.repeat(64),
        resultId: id, actor: { humanSubject: 'human', agentId: id }, outcome: 'committed', sequence: '1',
        knownAt: '2026-11-08T12:00:00.000Z', effectiveAt: '2026-11-08T12:00:00.000Z' } } }
  assert.equal(FinanceNativeSourceSchema.safeParse(source).success, true)
  assert.equal(FinanceNativeSourceSchema.safeParse({ ...source, requirement: { ...requirement, action: 'view' } }).success, false)
  for (const field of ['ledgerId', 'key', 'action']) {
    const receipt = { ...source.evidence.receipt, [field]: field === 'action' ? 'credit.issue' : randomUUID() }
    assert.equal(FinanceNativeSourceSchema.safeParse({ ...source,
      evidence: { ...source.evidence, receipt } }).success, false)
  }
  assert.equal(FinanceNativeSourceSchema.safeParse({ ...source, requirement: { ...requirement, action: 'view' },
    evidence: { ...source.evidence, access: 'view' } }).success, true)
})
