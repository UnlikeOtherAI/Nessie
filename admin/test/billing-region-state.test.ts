import assert from 'node:assert/strict'
import test from 'node:test'

import { billingRegionState } from '../src/facades/billing/region.js'

const scope = { organisationId: 'org', teamId: 'team', tokenVersion: 3, userId: 'user' }
const view = { region: null, currency: null, suggested_region: 'UK', suggested_currency: 'GBP', can_set: true } as const
const waiting = { isPending: true, isError: false }
const answered = <T>(data: T) => ({ isPending: false, isError: false, fetchStatus: 'idle' as const, data })

test('the region waits for the capability: loading, never a body with no answer', () => {
  // The production crash: the capability still loading leaves the region read disabled, which TanStack reports as
  // neither loading nor failed.
  assert.deepEqual(billingRegionState({ ...waiting, fetchStatus: 'fetching' }, waiting), { kind: 'loading' })
  assert.deepEqual(billingRegionState({ ...waiting, fetchStatus: 'paused' }, waiting), { kind: 'loading' })
  // The capability has its scope and the region read is on its way.
  assert.deepEqual(billingRegionState(answered({ scope }), waiting), { kind: 'loading' })
})

test('no billing session, or a capability with no scope, shows nothing', () => {
  assert.deepEqual(billingRegionState({ ...waiting, fetchStatus: 'idle' }, waiting), { kind: 'none' })
  assert.deepEqual(billingRegionState(answered({}), waiting), { kind: 'none' })
  assert.deepEqual(billingRegionState(answered(undefined), waiting), { kind: 'none' })
})

test('a failure names the read that failed, and only an answer is a view', () => {
  assert.deepEqual(billingRegionState({ isPending: false, isError: true, fetchStatus: 'idle' }, waiting),
    { kind: 'error', failed: 'capability' })
  assert.deepEqual(billingRegionState(answered({ scope }), { isPending: false, isError: true }),
    { kind: 'error', failed: 'region' })
  assert.deepEqual(billingRegionState(answered({ scope }), { isPending: false, isError: false, data: view }),
    { kind: 'view', view })
})
