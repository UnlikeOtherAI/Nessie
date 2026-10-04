import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CustomerOutcomeJobRecordSchema, OutcomeJobRecordSchema, customerOutcomeJobRecord,
} from '@nessie/schemas'

const id = '11111111-1111-4111-8111-111111111111'
const now = '2026-10-04T12:00:00.000Z'

test('customer outcome job projection omits internal token caps, USD estimates and provider prices', () => {
  const source = OutcomeJobRecordSchema.parse({
    id, organizationId: id, requesterUserId: id, originThreadId: id, leadAgentId: id,
    title: 'Research', outcome: 'Deliver an answer', status: 'awaiting_setup',
    setup: {
      id, revision: 1, status: 'proposed', createdAt: now,
      proposal: {
        scope: { resourceRefs: [], allowedActions: [], audience: { kind: 'private' } },
        budget: { currency: 'USD', maxTokens: 123456, maxCostCents: 98765 },
        estimate: { amountCents: 76543, currency: 'USD', unit: 'job', source: 'private', asOf: now },
        members: [], proposedAgents: [], deliverables: [],
      },
    },
    accessBlocks: [], artifacts: [], profileDetails: [{
      profileId: id, revisionId: id, label: 'Research model', guidance: '',
      intendedUses: '', limitations: '', provider: 'example', model: 'example-1',
      costSource: 'private', costUnit: 'million tokens', estimatedUnitCost: 0.75,
      pricingCurrency: 'USD', pricingAsOf: now,
    }],
    canFinish: false, canSaveTeam: false, canStop: false, createdAt: now, updatedAt: now,
  })
  const projected = customerOutcomeJobRecord(source)
  assert.equal(CustomerOutcomeJobRecordSchema.safeParse(projected).success, true)
  const wire = JSON.stringify(projected)
  for (const secret of ['123456', '98765', '76543', 'maxTokens', 'maxCostCents',
    'estimatedUnitCost', 'costSource', 'pricingCurrency', 'million tokens']) {
    assert.equal(wire.includes(secret), false, secret)
  }
  assert.equal(projected.profileDetails[0]?.label, 'Research model')
})
