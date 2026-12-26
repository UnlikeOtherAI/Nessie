import assert from 'node:assert/strict'
import { test } from 'node:test'

import { CheckRegisterMonitorInputSchema, ComplianceObligationSourceSchema } from '../finance-compliance.js'

test('a register check is recorded by a person, and a deadline saved by an agent earlier still opens', () => {
  assert.equal(CheckRegisterMonitorInputSchema.safeParse({ recordedBy: 'manual' }).success, true)
  assert.equal(CheckRegisterMonitorInputSchema.safeParse({}).success, true)
  assert.equal(CheckRegisterMonitorInputSchema.safeParse({ recordedBy: 'agent' }).success, false)
  assert.equal(ComplianceObligationSourceSchema.parse('agent'), 'agent')
})
