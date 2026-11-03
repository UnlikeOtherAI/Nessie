import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientError } from '@nessie/client-core'
import type { DeepCrmApprovalContext } from '@nessie/schemas'

import i18n from '../src/i18n/i18n.js'
import { loadAllTestLanguages } from './support/localization-assertions.js'
import {
  deepCrmApprovalStanding,
  deepCrmResolveFailure,
  deepCrmResolvedCopy,
  deepCrmStandingReason,
  deepCrmWhoMayPress,
  type DeepCrmApprovalViewer,
} from '../src/components/features/deep-crm/deep-crm-approval-view.js'

await loadAllTestLanguages()
await i18n.changeLanguage('en-GB')

/**
 * Verification case 36 (docs/plans/2026-09-28-deepcrm-agent-tools/
 * waves-and-verification.md): the DeepCRM approval card's viewer states — may
 * press, the requester, a member, not signed in — and its resolved variants.
 * The card reads standing from the products list's `crm.viewer`, so it never
 * offers a press the resolve route refuses.
 */

const REQUESTER = '11111111-1111-4111-8111-111111111111'
const ADMIN = '22222222-2222-4222-8222-222222222222'
const TEAM = '33333333-3333-4333-8333-333333333333'
const OTHER_TEAM = '44444444-4444-4444-8444-444444444444'

const context = (overrides: Partial<DeepCrmApprovalContext> = {}): DeepCrmApprovalContext => ({
  agentName: 'Sales Assistant',
  argumentsSummary: 'survivor_id: rec_1, merged_ids: [rec_2]',
  exposedName: 'mcp_crm_merge_records',
  kind: 'approval',
  message: "Approve merging 'Anna Novak' (B) into 'Anna Nováková' (A)?",
  requesterName: 'Ondrej',
  requesterUserId: REQUESTER,
  requiredRole: 'admin',
  teamId: TEAM,
  teamName: 'Sales',
  tool: 'crm_merge_records',
  ...overrides,
})

const viewer = (
  userId: string,
  role: 'owner' | 'admin' | 'member' | null,
  signedIn = true,
  teamId = TEAM,
): DeepCrmApprovalViewer => ({ crm: { role, signedIn }, teamId, userId })

test('missing live requester labels remain honest without changing who may confirm', () => {
  const unnamed = context({ kind: 'confirm', requesterName: null, teamName: null })
  assert.equal(deepCrmWhoMayPress(unnamed), 'Only the person who requested this can confirm it.')
  assert.equal(deepCrmApprovalStanding(unnamed, viewer(REQUESTER, 'member')), 'may_press')
})

test('an admin other than the requester may approve an admin-level change; an owner may too', () => {
  assert.equal(deepCrmApprovalStanding(context(), viewer(ADMIN, 'admin')), 'may_press')
  assert.equal(deepCrmApprovalStanding(context(), viewer(ADMIN, 'owner')), 'may_press')
  assert.equal(deepCrmStandingReason('may_press', context()), null)
})

test('an owner-level change: an admin is refused, in the words of who may approve', () => {
  const ownerOnly = context({ requiredRole: 'owner' })
  assert.equal(deepCrmApprovalStanding(ownerOnly, viewer(ADMIN, 'admin')), 'role')
  assert.equal(deepCrmApprovalStanding(ownerOnly, viewer(ADMIN, 'owner')), 'may_press')
  assert.equal(deepCrmStandingReason('role', ownerOnly), 'Only a team owner other than Ondrej approves this.')
})

test('the requester cannot approve their own change', () => {
  assert.equal(deepCrmApprovalStanding(context(), viewer(REQUESTER, 'owner')), 'requester')
  assert.equal(deepCrmStandingReason('requester', context()), 'You asked for this; someone else must approve it.')
})

test('a member reads who may approve as the reason', () => {
  assert.equal(deepCrmApprovalStanding(context(), viewer(ADMIN, 'member')), 'role')
  assert.equal(deepCrmStandingReason('role', context()), 'A team admin or owner other than Ondrej approves this.')
})

test('not signed in for the team — or acting in another team — says to sign in there', () => {
  assert.equal(deepCrmApprovalStanding(context(), viewer(ADMIN, 'admin', false)), 'not_signed_in')
  assert.equal(deepCrmApprovalStanding(context(), viewer(ADMIN, 'admin', true, OTHER_TEAM)), 'not_signed_in')
  assert.equal(deepCrmApprovalStanding(context(), { crm: null, teamId: TEAM, userId: ADMIN }), 'not_signed_in')
  assert.equal(deepCrmStandingReason('not_signed_in', context()), 'Sign in with UnlikeOtherAI in Sales to answer this.')
})

test('a confirmation is the person the run acts for, and nobody else', () => {
  const confirm = context({ kind: 'confirm', requiredRole: null })
  assert.equal(deepCrmApprovalStanding(confirm, viewer(REQUESTER, 'member')), 'may_press')
  assert.equal(deepCrmApprovalStanding(confirm, viewer(ADMIN, 'owner')), 'not_person')
  assert.equal(deepCrmApprovalStanding(confirm, viewer(REQUESTER, 'member', false)), 'not_signed_in')
  assert.equal(deepCrmWhoMayPress(confirm), 'Only Ondrej can confirm this.')
  assert.equal(deepCrmStandingReason('not_person', confirm), 'Only Ondrej can confirm this.')
})

const record = (overrides: Partial<Parameters<typeof deepCrmResolvedCopy>[0]> = {}) => ({
  createdAt: '2026-09-28T09:00:00.000Z',
  expiresAt: '2026-09-29T08:00:00.000Z',
  resolutionNote: null,
  resolvedAt: '2026-09-28T10:00:00.000Z',
  status: 'approved',
  ...overrides,
})
const at = () => '2 h ago'

test('resolved: approved, rejected with its note, confirmed, declined', () => {
  assert.deepEqual(deepCrmResolvedCopy(record(), context(), 'Jana', at), {
    line: 'Approved by Jana · 2 h ago',
    note: null,
  })
  assert.deepEqual(
    deepCrmResolvedCopy(record({ resolutionNote: 'Not the same person.', status: 'rejected' }), context(), 'Jana', at),
    { line: 'Rejected by Jana · 2 h ago', note: 'Not the same person.' },
  )
  const confirm = context({ kind: 'confirm', requiredRole: null })
  assert.equal(deepCrmResolvedCopy(record(), confirm, 'Ondrej', at).line, 'Confirmed by Ondrej · 2 h ago')
  assert.equal(deepCrmResolvedCopy(record({ status: 'rejected' }), confirm, 'Ondrej', at).line, 'Declined by Ondrej · 2 h ago')
  assert.equal(deepCrmResolvedCopy(record(), context(), null, at).line, 'Approved by someone · 2 h ago')
})

test('expired: nobody decided in 23 h or 14 min, DeepCRM changed the tool, or the team turned DeepCRM off', () => {
  assert.equal(
    deepCrmResolvedCopy(record({ resolvedAt: null, status: 'expired' }), context(), null, at).line,
    'Nobody decided within 23 hours',
  )
  assert.equal(
    deepCrmResolvedCopy(record({
      expiresAt: '2026-09-28T09:14:00.000Z', resolvedAt: null, status: 'expired',
    }), context({ kind: 'confirm', requiredRole: null }), null, at).line,
    'Nobody decided within 14 minutes',
  )
  assert.equal(
    deepCrmResolvedCopy(record({ resolutionNote: 'tool_changed', status: 'expired' }), context(), null, at).line,
    'DeepCRM changed this tool before anyone decided',
  )
  assert.equal(
    deepCrmResolvedCopy(record({ resolutionNote: 'team_off', status: 'expired' }), context(), null, at).line,
    'DeepCRM was turned off for Sales before anyone decided',
  )
})

test('each refusal of the resolve route is worded, and anything else is left to the caller', () => {
  const refusal = (code: string, status: number) => new ApiClientError('refused', code, status)
  assert.equal(
    deepCrmResolveFailure(refusal('DEEPCRM_SIGN_IN_REQUIRED', 403), context()),
    'Sign in with UnlikeOtherAI in Sales to answer this.',
  )
  assert.equal(
    deepCrmResolveFailure(refusal('DEEPCRM_APPROVER_MUST_DIFFER', 403), context()),
    'You asked for this; someone else must approve it.',
  )
  assert.equal(
    deepCrmResolveFailure(refusal('DEEPCRM_APPROVER_ROLE_REQUIRED', 403), context({ requiredRole: 'owner' })),
    'Only a team owner other than Ondrej approves this.',
  )
  assert.equal(
    deepCrmResolveFailure(refusal('APPROVER_REQUIRED', 403), context({ kind: 'confirm', requiredRole: null })),
    'Only Ondrej can confirm this.',
  )
  assert.equal(deepCrmResolveFailure(refusal('ALREADY_RESOLVED', 409), context()), null)
  assert.equal(deepCrmResolveFailure(new Error('network'), context()), null)
})
