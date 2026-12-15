import assert from 'node:assert/strict'
import test from 'node:test'

import { billingCyclesListV2ConformanceFixture } from '@unlikeotherai/billing-statement-protocol'

import { mergeBillingCyclePage } from '../src/lib/billing-cycle-pagination'

const base = billingCyclesListV2ConformanceFixture.cycles[0]!
const oldTeam = { ...base, cycle_id: 'old-team' }
const org = { ...base, cycle_id: 'org', scope: {
  ...base.scope, cycle_scope: 'organisation' as const, team_id: null,
} }
const june = { ...base, cycle_id: 'june', period: { ...base.period, month: '2026-06' } }

test('first-page refresh replaces an immutable revision of the same team month', () => {
  const revised = { ...oldTeam, cycle_id: 'new-team', state: 'voided' as const }
  const result = mergeBillingCyclePage([oldTeam, org, june], [revised, org], true)
  assert.deepEqual(result.map((cycle) => cycle.cycle_id), ['new-team', 'org', 'june'])
})

test('older page replaces a same-month revision without duplicating the row', () => {
  const revised = { ...june, cycle_id: 'new-june', state: 'adjusted' as const }
  const result = mergeBillingCyclePage([oldTeam, june], [revised], false)
  assert.deepEqual(result.map((cycle) => cycle.cycle_id), ['old-team', 'new-june'])
})

test('two products in one organisation month retain separate cycle rows', () => {
  const otherProduct = { ...oldTeam, cycle_id: 'other-product', product: {
    ...oldTeam.product, id: 'another-product', identifier: 'deepwater',
  } }
  assert.deepEqual(mergeBillingCyclePage([oldTeam], [otherProduct], false).map((cycle) => cycle.cycle_id),
    ['old-team', 'other-product'])
})
