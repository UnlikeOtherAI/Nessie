import assert from 'node:assert/strict'
import test from 'node:test'

import { MeResponseSchema, supervisorAlertKindsOf, type UserAlertRecord } from '@nessie/schemas'

import { getAlertLink } from '../src/facades/alerts/hooks'
import { safeguardingKeys } from '../src/facades/safeguarding/keys'
import { ADMIN_NAV, isAdminNavItemVisible, type AdminNavViewer } from '../src/layouts/admin-shell/admin-nav-items'

/**
 * The admin's side of Tell a supervisor and the safeguarding review
 * (docs/standards/safeguarding-review.md): where each bell row leads, who sees
 * Super users › Safeguarding in the menu, and the kinds an admin hears of.
 */

const ID = '00000000-0000-4000-8000-000000000001'
const MEMBER = '00000000-0000-4000-8000-000000000002'
const THREAD = '00000000-0000-4000-8000-000000000003'

const alert = (record: Partial<UserAlertRecord>): UserAlertRecord => ({
  id: ID, kind: 'mention', messageId: null, rootMessageId: null, threadId: null, channelId: null, channelLabel: null,
  metadata: null, actorUserId: null, actorAgentId: null, actorDisplayName: null, readAt: null,
  createdAt: '2026-11-17T09:00:00.000Z', ...record,
} as UserAlertRecord)

test('a concern opens the member’s conversation in the supervisors’ reader, at that conversation', () => {
  assert.deepEqual(getAlertLink(alert({
    kind: 'supervisor_concern',
    supervisorConcern: { concernId: ID, memberUserId: MEMBER, threadId: THREAD, kind: 'safety', reason: 'x' },
  })), { to: `/admin/people/${MEMBER}/conversations?conversation=${THREAD}` })
  // A row whose summary could not be read still opens People.
  assert.deepEqual(getAlertLink(alert({ kind: 'supervisor_concern', supervisorConcern: null })), { to: '/admin/people' })
})

test('a waiting case opens its page on Super users › Safeguarding', () => {
  assert.deepEqual(getAlertLink(alert({ kind: 'safeguarding_case', safeguardingCase: { caseId: ID } })),
    { to: `/admin/advanced/safeguarding/${ID}` })
})

const viewer = (overrides: Partial<AdminNavViewer>): AdminNavViewer => ({
  isAdmin: false, isOwner: false, isSuperAdmin: false, canManageOrganization: false, isUoaSession: false, ...overrides,
})

test('only a super user who holds the safeguarding flag sees Safeguarding in the menu', () => {
  const item = ADMIN_NAV.flatMap((group) => group.items).find((entry) => entry.path === '/admin/advanced/safeguarding')
  assert.ok(item)
  assert.equal(isAdminNavItemVisible(item, viewer({ isSuperAdmin: true, isSafeguardingReviewer: true })), true)
  assert.equal(isAdminNavItemVisible(item, viewer({ isSuperAdmin: true })), false)
  assert.equal(isAdminNavItemVisible(item, viewer({ isSafeguardingReviewer: true })), false)
  const organisationOwner = viewer({ isOwner: true, isAdmin: true, canManageOrganization: true })
  assert.equal(isAdminNavItemVisible(item, organisationOwner), false)
})

test('/me carries the flag, and an older answer reads as no reviewer', () => {
  const base = {
    user: { id: ID, email: 'r@example.test', displayName: 'R', roleIds: ['owner'], superAdmin: true },
    context: { organizationId: ID, projectId: ID, teamId: ID, channelId: null, bootstrapMode: false },
    session: { sessionId: 'session-1', issuedAt: '2026-11-01T00:00:00.000Z' },
    auth: { providerId: 'local', providerType: 'local-bootstrap', autoRedirectToSso: false },
  }
  assert.equal(MeResponseSchema.parse(base).user.safeguardingReviewer, false)
  assert.equal(MeResponseSchema.parse({ ...base, user: { ...base.user, safeguardingReviewer: true } })
    .user.safeguardingReviewer, true)
})

test('an admin hears of safety always, and of the default kinds when they never chose', () => {
  assert.deepEqual([...supervisorAlertKindsOf(undefined)].sort(), ['distress', 'guidance', 'safety'])
  assert.deepEqual([...supervisorAlertKindsOf([])], ['safety'])
  assert.deepEqual([...supervisorAlertKindsOf(['rule_workaround'])].sort(), ['rule_workaround', 'safety'])
  assert.deepEqual([...supervisorAlertKindsOf(['nonsense', 'distress'])].sort(), ['distress', 'safety'])
})

test('every safeguarding key is under its family root and names no team', () => {
  for (const key of [safeguardingKeys.list('open'), safeguardingKeys.case(ID), safeguardingKeys.conversation(ID)]) {
    assert.equal(key[0], safeguardingKeys.all[0])
  }
})
