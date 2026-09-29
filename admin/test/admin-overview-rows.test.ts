import assert from 'node:assert/strict'
import test from 'node:test'

import type { AdminOverviewItem } from '@nessie/schemas'
import type { BillingCreditsV1 } from '@unlikeotherai/billing-statement-protocol'

import {
  creditsRow,
  overviewRow,
  uncheckedCopy,
} from '../src/components/features/overview/overview-rows.js'

// Admin › Overview: every row says what needs deciding in a sentence and opens
// exactly the page — at exactly the scope — where it is decided.

const DESIGN = '11111111-1111-4111-8111-111111111111'
const names = (teamId: string) => (teamId === DESIGN ? 'Design' : 'A team')
const row = (item: AdminOverviewItem) => overviewRow(item, names)

test('invitations open People’s pending list, and say how many need approval', () => {
  const waiting = row({ awaitingApproval: 1, capped: false, count: 3, kind: 'invitations_waiting' })
  assert.deepEqual(waiting.title, { key: 'overview.invitations.title', values: { count: 3 } })
  assert.deepEqual(waiting.detail, { key: 'overview.invitations.approvalWaiting', values: { count: 1 } })
  assert.equal(waiting.href, '/admin/people?scope=organisation&tab=pending')
  assert.deepEqual(
    row({ awaitingApproval: 0, capped: true, count: 1000, kind: 'invitations_waiting' }).title,
    { key: 'overview.invitations.capped', values: { count: 1000 } },
  )
})

test('one stopped schedule opens itself; several open the list, narrowed when they all failed', () => {
  const one = row({ count: 1, kind: 'schedules_stopped', needsSignIn: 1, triggerId: 'trigger-1' })
  assert.deepEqual(one.title, { key: 'overview.schedules.title', values: { count: 1 } })
  assert.deepEqual(one.detail, { key: 'overview.schedules.signIn', values: { count: 1 } })
  assert.equal(one.href, '/admin/automations/triggers/trigger-1')
  assert.equal(row({ count: 2, kind: 'schedules_stopped', needsSignIn: 0 }).href, '/admin/automations?status=error')
  // The status strip has no "needs sign-in" value, so a mix opens the whole list.
  const mixed = row({ count: 3, kind: 'schedules_stopped', needsSignIn: 1 })
  assert.equal(mixed.href, '/admin/automations')
  assert.deepEqual(mixed.detail, { key: 'overview.schedules.signIn', values: { count: 1 } })
})

test('held work opens its trigger’s machine access', () => {
  const waiting = row({ kind: 'work_waiting_for_computer', tickets: 2, triggerId: 't 1', triggerName: 'Build board' })
  assert.deepEqual(waiting.title, {
    key: 'overview.computer.title', values: { count: 2, triggerName: 'Build board' },
  })
  assert.equal(waiting.href, '/admin/automations/triggers/t%201#machine-access')
})

test('accounts needing attention open Company connections at the scope that holds them', () => {
  const team = row({ count: 2, kind: 'accounts_need_attention', teamId: DESIGN })
  assert.deepEqual(team.title, {
    key: 'overview.accounts.teamTitle', values: { count: 2, teamName: 'Design' },
  })
  assert.deepEqual(team.detail, { key: 'overview.accounts.detail', values: { count: 2 } })
  assert.equal(team.href, `/admin/connections?scope=team:${DESIGN}`)
  const company = row({ count: 1, kind: 'accounts_need_attention' })
  assert.deepEqual(company.title, { key: 'overview.accounts.companyTitle', values: { count: 1 } })
  assert.deepEqual(company.detail, { key: 'overview.accounts.detail', values: { count: 1 } })
  assert.equal(company.href, '/admin/connections')
  // One row per scope, so a team's and the organisation's never share a key.
  assert.notEqual(team.id, company.id)
})

test('a rule to re-authorise opens itself on People’s automatic access tab', () => {
  assert.equal(
    row({ count: 1, kind: 'automatic_access_needs_reauthorization', ruleId: 'rule-1' }).href,
    '/admin/people?scope=organisation&tab=automatic&automaticMembershipRule=rule-1',
  )
  assert.deepEqual(
    row({ count: 2, kind: 'automatic_access_needs_reauthorization' }).title,
    { key: 'overview.automaticAccess.title', values: { count: 2 } },
  )
})

test('a DeepCRM sync to repair opens the DeepCRM app page, naming the one team', () => {
  const one = row({ count: 1, kind: 'deep_crm_sync_needs_reauthorization', teamId: DESIGN })
  assert.deepEqual(one.title, { key: 'overview.deepCrm.teamTitle', values: { teamName: 'Design' } })
  assert.deepEqual(one.detail, { key: 'overview.deepCrm.detail' })
  assert.equal(one.href, '/admin/apps/deep-crm')
  assert.deepEqual(
    row({ count: 3, kind: 'deep_crm_sync_needs_reauthorization' }).title,
    { key: 'overview.deepCrm.title', values: { count: 3 } },
  )
})

test('models still in use open AI models at the scope that turned them off', () => {
  const organisation = row({ agents: 5, kind: 'models_disabled_in_use', models: 2 })
  assert.deepEqual(organisation.title, {
    key: 'overview.models.title', values: { agentCount: 5, count: 5, modelCount: 2 },
  })
  assert.equal(organisation.href, '/admin/models')
  const team = row({ agents: 1, kind: 'models_disabled_in_use', models: 1, teamId: DESIGN })
  assert.deepEqual(team.title, {
    key: 'overview.models.teamTitle', values: { agentCount: 1, count: 1, modelCount: 1, teamName: 'Design' },
  })
  assert.equal(team.href, `/admin/models?scope=team:${DESIGN}`)
})

test('what could not be checked is said, never read as nothing', () => {
  assert.equal(uncheckedCopy([]), null)
  assert.deepEqual(uncheckedCopy(['invitations', 'automatic_access']), {
    key: 'overview.unchecked.multiple',
  })
})

const credits = (fields: Record<string, unknown>) => ({
  automatic_top_up: { description: 'Top-up is paused: update the card.', state: 'active' },
  credit_balance: { description: 'Nothing is left this period.', state: 'available' },
  viewer: { role: 'billing_manager' },
  ...fields,
}) as unknown as BillingCreditsV1

test('credits are the billing manager’s row, only when spent or when top-up needs somebody', () => {
  assert.equal(creditsRow(undefined), null)
  assert.equal(creditsRow(credits({})), null)
  const spent = creditsRow(credits({ credit_balance: { description: 'Nothing is left this period.', state: 'zero' } }))
  assert.deepEqual(spent && [spent.title, spent.detail, spent.href], [
    { key: 'overview.credits.zero' }, { key: 'overview.credits.zeroDetail' }, '/admin/billing',
  ])
  assert.deepEqual(
    creditsRow(credits({ automatic_top_up: { description: 'Update the card.', state: 'requires_action' } }))?.title,
    { key: 'overview.credits.topUp' },
  )
  // A member's projection is never an Overview row: buying credits is the manager's.
  assert.equal(
    creditsRow(credits({
      credit_balance: { description: 'x', state: 'debt' },
      viewer: { role: 'member' },
    })),
    null,
  )
})
