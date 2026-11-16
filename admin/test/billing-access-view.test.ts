import assert from 'node:assert/strict'
import test from 'node:test'
import type { BillingAccess } from '@nessie/schemas'
import { billingAccessDismissalKey, billingAccessView } from '../src/components/features/billing/billing-access-view.js'

type Reason = NonNullable<BillingAccess['manager_reason']>
const state = (manager: boolean, status: BillingAccess['access']['status'], credits: boolean,
  reason: Reason | null = null): BillingAccess => ({
  schema_version: 1, generated_at: '2026-11-16T10:00:00.000Z',
  subject: { product: 'nessie', organisation_id: 'org', team_id: 'team', user_id: 'user' },
  can_manage_billing: manager,
  access: { allowed: status !== 'payment_required', status,
    deadline: status === 'transition' || status === 'renewal_grace' ? '2026-11-23T10:00:00.000Z' : null },
  consumables: { available: credits },
  ...(manager ? { manager_reason: reason } : {}),
})
const summary = (value: BillingAccess) => {
  const view = billingAccessView(value)
  return view && [view.kind, view.title, view.action, view.dismissible].join(' ')
}

test('a paid organisation and a member during the free trial are told nothing', () => {
  assert.equal(billingAccessView(state(true, 'paid', true)), null)
  assert.equal(billingAccessView(state(true, 'agreement', true)), null)
  assert.equal(billingAccessView(state(false, 'paid', true)), null)
  assert.equal(billingAccessView(state(false, 'transition', true)), null)
})

test('a billing manager gets one reminder with the action that resolves it', () => {
  assert.equal(summary(state(true, 'transition', true, 'setup_required')), 'trial trialTitle setUpBilling true')
  assert.equal(summary(state(true, 'renewal_grace', true, 'card_expired')), 'deadline cardExpiredTitle updatePayment false')
  assert.equal(summary(state(true, 'renewal_grace', true, 'payment_action_required')),
    'deadline confirmTitle approvePayment false')
  assert.equal(summary(state(true, 'renewal_grace', true, 'payment_required')), 'deadline renewalTitle goToBilling false')
  assert.equal(summary(state(true, 'paid', false)), 'credits creditsTitle addCredits true')
  // Empty credits ride along as a second sentence; the earlier deadline keeps the title.
  assert.equal(billingAccessView(state(true, 'transition', false, 'setup_required'))?.extra, 'creditsAlso')
  assert.equal(billingAccessView(state(true, 'transition', true, 'setup_required'))?.extra, null)
})

test('held access replaces the page, with the reason only for a billing manager', () => {
  assert.equal(summary(state(true, 'payment_required', false, 'transition_ended')),
    'paused trialEndedTitle setUpBilling false')
  assert.equal(summary(state(true, 'payment_required', false, 'setup_required')), 'paused setupTitle setUpBilling false')
  assert.equal(summary(state(true, 'payment_required', false, 'card_expired')),
    'paused cardExpiredTitle updatePayment false')
  assert.equal(summary(state(true, 'payment_required', false, 'payment_action_required')),
    'paused confirmTitle approvePayment false')
  assert.equal(summary(state(true, 'payment_required', false, 'payment_required')), 'paused pausedTitle goToBilling false')
  const member = billingAccessView(state(false, 'payment_required', false))
  assert.deepEqual([member?.title, member?.body, member?.action], ['pausedTitle', 'memberPausedBody', null])
})

test('a member is asked to tell an admin and is offered no billing action', () => {
  assert.equal(summary(state(false, 'renewal_grace', true)), 'deadline memberDeadlineTitle  true')
  assert.equal(summary(state(false, 'paid', false)), 'credits creditsTitle  true')
})

test('a dismissed trial reminder returns the next day and empty credits when they next run out', () => {
  const trial = state(true, 'transition', true, 'setup_required')
  const monday = billingAccessDismissalKey(trial, 'trial', new Date(2026, 10, 16, 9))
  assert.equal(billingAccessDismissalKey(trial, 'trial', new Date(2026, 10, 16, 23)), monday)
  assert.notEqual(billingAccessDismissalKey(trial, 'trial', new Date(2026, 10, 17, 9)), monday)
  const credits = state(true, 'paid', false)
  assert.equal(billingAccessDismissalKey(credits, 'credits', new Date(2026, 10, 16)),
    billingAccessDismissalKey(credits, 'credits', new Date(2026, 10, 30)))
})
