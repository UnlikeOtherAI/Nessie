import assert from 'node:assert/strict'
import test from 'node:test'

import { QueryClient } from '@tanstack/react-query'

import {
  billingPurchaseStatusKey,
  billingRecurringAddonsKey,
} from '../src/facades/billing/hooks.js'

const teamA = {
  organisationId: 'uoa-org',
  teamId: 'uoa-team-a',
  tokenVersion: 7,
  userId: 'uoa-user',
}
const teamB = {
  ...teamA,
  teamId: 'uoa-team-b',
}

test('switching the active UOA team cannot reuse a manager billing projection', () => {
  const queryClient = new QueryClient()
  const addons = { offers: [] }
  queryClient.setQueryData(billingRecurringAddonsKey(teamA, 'cs'), addons)

  assert.deepEqual(queryClient.getQueryData(billingRecurringAddonsKey(teamA, 'cs')), addons)
  assert.equal(queryClient.getQueryData(billingRecurringAddonsKey(teamB, 'cs')), undefined)
  assert.notDeepEqual(billingPurchaseStatusKey(teamA, 'cs', 'p'), billingPurchaseStatusKey(teamB, 'cs', 'p'))
})

test('the credential epoch is part of every exact UOA billing cache key', () => {
  assert.notDeepEqual(
    billingRecurringAddonsKey(teamA, 'cs'),
    billingRecurringAddonsKey({ ...teamA, tokenVersion: 8 }, 'cs'),
  )
})

test('selected presentation locale is part of each localized billing cache key', () => {
  assert.notDeepEqual(billingRecurringAddonsKey(teamA, 'cs'), billingRecurringAddonsKey(teamA, 'en-GB'))
  assert.notDeepEqual(billingPurchaseStatusKey(teamA, 'cs', 'p'), billingPurchaseStatusKey(teamA, 'en-GB', 'p'))
})
