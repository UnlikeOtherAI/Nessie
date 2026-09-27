import assert from 'node:assert/strict'
import test from 'node:test'

import type { AdminOverviewItem } from '@nessie/schemas'
import type { BillingCreditsV1 } from '@unlikeotherai/billing-statement-protocol'

import {
  creditsRow,
  overviewRow,
  uncheckedSentence,
} from '../src/components/features/overview/overview-rows.js'

// Admin › Overview: every row says what needs deciding in a sentence and opens
// exactly the page — at exactly the scope — where it is decided.

const DESIGN = '11111111-1111-4111-8111-111111111111'
const names = (teamId: string) => (teamId === DESIGN ? 'Design' : 'A team')
const row = (item: AdminOverviewItem) => overviewRow(item, names)

test('invitations open People’s pending list, and say how many need approval', () => {
  const waiting = row({ awaitingApproval: 1, capped: false, count: 3, kind: 'invitations_waiting' })
  assert.equal(waiting.title, '3 invitations haven’t been accepted')
  assert.equal(waiting.detail, '1 of them is waiting for approval in your sign-in provider.')
  assert.equal(waiting.href, '/admin/people?scope=organisation&tab=pending')
  assert.equal(
    row({ awaitingApproval: 0, capped: true, count: 1000, kind: 'invitations_waiting' }).title,
    'More than 1,000 invitations haven’t been accepted',
  )
})

test('one stopped schedule opens itself; several open the list, narrowed when they all failed', () => {
  const one = row({ count: 1, kind: 'schedules_stopped', needsSignIn: 1, triggerId: 'trigger-1' })
  assert.equal(one.title, '1 schedule has stopped running')
  assert.equal(one.detail, 'It needs somebody to sign in again.')
  assert.equal(one.href, '/admin/automations/triggers/trigger-1')
  assert.equal(row({ count: 2, kind: 'schedules_stopped', needsSignIn: 0 }).href, '/admin/automations?status=error')
  // The status strip has no "needs sign-in" value, so a mix opens the whole list.
  const mixed = row({ count: 3, kind: 'schedules_stopped', needsSignIn: 1 })
  assert.equal(mixed.href, '/admin/automations')
  assert.equal(mixed.detail, '1 of them needs somebody to sign in again.')
})

test('held work opens its trigger’s machine access', () => {
  const waiting = row({ kind: 'work_waiting_for_computer', tickets: 2, triggerId: 't 1', triggerName: 'Build board' })
  assert.equal(waiting.title, 'Build board: 2 tickets are waiting for a computer')
  assert.equal(waiting.href, '/admin/automations/triggers/t%201#machine-access')
})

test('accounts needing attention open Company connections at the scope that holds them', () => {
  const team = row({ count: 2, kind: 'accounts_need_attention', teamId: DESIGN })
  assert.equal(team.title, 'Design: 2 accounts need attention')
  assert.equal(team.detail, 'Agents can’t use them until they work again. Company connections says what each one needs.')
  assert.equal(team.href, `/admin/connections?scope=team:${DESIGN}`)
  const company = row({ count: 1, kind: 'accounts_need_attention' })
  assert.equal(company.title, '1 company account needs attention')
  assert.equal(company.detail, 'Agents can’t use it until it works again. Company connections says what it needs.')
  assert.equal(company.href, '/admin/connections')
  // One row per scope, so a team's and the organisation's never share a key.
  assert.notEqual(team.id, company.id)
})

test('a rule to re-authorise opens itself on People’s automatic access tab', () => {
  assert.equal(
    row({ count: 1, kind: 'automatic_access_needs_reauthorization', ruleId: 'rule-1' }).href,
    '/admin/people?scope=organisation&tab=automatic&automaticMembershipRule=rule-1',
  )
  assert.equal(
    row({ count: 2, kind: 'automatic_access_needs_reauthorization' }).title,
    '2 automatic team access rules need re-authorising',
  )
})

test('models still in use open AI models at the scope that turned them off', () => {
  const organisation = row({ agents: 5, kind: 'models_disabled_in_use', models: 2 })
  assert.equal(organisation.title, '5 agents still run on 2 models you turned off')
  assert.equal(organisation.href, '/admin/models')
  const team = row({ agents: 1, kind: 'models_disabled_in_use', models: 1, teamId: DESIGN })
  assert.equal(team.title, 'Design: 1 agent still runs on a model the team turned off')
  assert.equal(team.href, `/admin/models?scope=team:${DESIGN}`)
})

test('what could not be checked is said, never read as nothing', () => {
  assert.equal(uncheckedSentence([]), null)
  assert.equal(
    uncheckedSentence(['invitations', 'automatic_access']),
    'Your sign-in provider couldn’t be reached, so invitations and automatic team access couldn’t be checked. '
      + 'Try again in a moment.',
  )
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
    'Credits have run out', 'Nothing is left this period.', '/admin/billing',
  ])
  assert.equal(
    creditsRow(credits({ automatic_top_up: { description: 'Update the card.', state: 'requires_action' } }))?.title,
    'Automatic top-up needs attention',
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
