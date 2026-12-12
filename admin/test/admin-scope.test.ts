import assert from 'node:assert/strict'
import test from 'node:test'
import i18n, { initializeLocalization } from '../src/i18n/i18n.js'

import {
  ORGANISATION_SCOPE,
  resolveAdminScope,
  teamScopedPath,
  teamScopeValue,
  type AdminScopeOption,
} from '../src/lib/admin-scope.js'
import {
  connectionScopeOptions,
  keyScopeOptions,
  modelScopeOptions,
  ownComputersDoorway,
  peopleScopeOptions,
  teamDoorway,
  teamScopeOption,
  type ScopeViewer,
} from '../src/pages/admin/scope-entitlements.js'
import { teamInheritanceChips } from '../src/components/features/settings/setting-inheritance.js'
import { scopedSettingLockReason } from '../src/components/features/settings/ScopedSettingGate.js'
import { connectedMailSettingsPath } from '../src/facades/mail/settings-path.js'
import type { ResolvedSetting } from '../src/facades/settings/hooks.js'

await initializeLocalization()
await i18n.changeLanguage('en-GB')

// The Organisation pages' scope switch (docs/plans/2026-09-26-admin-ux-overhaul.md
// §6.8): the scopes a page offers are decided by the API gate each one
// carries, never by the team the session is in; the address always names the
// target of a write; and a team the address names but the page does not offer
// is an error rather than a quiet fall-back.

const DESIGN = { id: '11111111-1111-4111-8111-111111111111', name: 'Design', viewerIsMember: true }
const SALES = { id: '22222222-2222-4222-8222-222222222222', name: 'Sales', viewerIsMember: false }
const TEAMS = [DESIGN, SALES]

const OWNER: ScopeViewer = { isOrganizationAdmin: true, isOwner: true }
const ADMIN: ScopeViewer = { isOrganizationAdmin: true, isOwner: false }
const MEMBER: ScopeViewer = { isOrganizationAdmin: false, isOwner: false }

const usable = (options: readonly AdminScopeOption[]) =>
  options.filter((option) => !option.unavailableReason).map((option) => option.value)

const disabled = (options: readonly AdminScopeOption[]) =>
  options.filter((option) => option.unavailableReason).map((option) => option.value)

test('AI models: the organisation is the owner’s, every team is any owner’s or admin’s', () => {
  assert.deepEqual(usable(modelScopeOptions(OWNER, TEAMS)), [
    ORGANISATION_SCOPE,
    teamScopeValue(DESIGN.id),
    teamScopeValue(SALES.id),
  ])

  // An admin is shown the organisation — disabled, with who holds it — and
  // every team, whether or not they are in it: the team routes answer
  // `requireOrgAdmin` for any team of the organisation.
  const admin = modelScopeOptions(ADMIN, TEAMS)
  assert.deepEqual(disabled(admin), [ORGANISATION_SCOPE])
  assert.match(admin[0]?.unavailableReason ?? '', /organisation owner/)
  assert.deepEqual(usable(admin), [teamScopeValue(DESIGN.id), teamScopeValue(SALES.id)])

  // A member may use none of it, so the page refuses rather than listing.
  assert.deepEqual(usable(modelScopeOptions(MEMBER, TEAMS)), [])
})

test('Keys: every scope above a person’s own is the owner’s', () => {
  assert.equal(usable(keyScopeOptions(OWNER, TEAMS)).length, 3)
  for (const viewer of [ADMIN, MEMBER]) {
    const options = keyScopeOptions(viewer, TEAMS)
    assert.deepEqual(usable(options), [])
    // Listed disabled, so a team page's Keys doorway can say who holds it.
    assert.match(teamScopeOption(options, DESIGN.id)?.unavailableReason ?? '', /organisation owner/)
  }
})

test('Company connections: the organisation and every team are any owner’s or admin’s', () => {
  assert.equal(usable(connectionScopeOptions(OWNER, TEAMS)).length, 3)
  assert.equal(usable(connectionScopeOptions(ADMIN, TEAMS)).length, 3)
  assert.deepEqual(usable(connectionScopeOptions(MEMBER, TEAMS)), [])
})

test('People: the organisation and every team for its administrators, a member’s own teams for them', () => {
  // `GET /api/v1/identity/people?team=` answers any team for the organisation's
  // administrators, so the switch offers every team, not just theirs.
  const administrator = peopleScopeOptions(
    { administration: 'allowed', bound: true, isOrganizationAdmin: false, isOwner: false },
    TEAMS,
  )
  assert.deepEqual(usable(administrator), [
    ORGANISATION_SCOPE, teamScopeValue(DESIGN.id), teamScopeValue(SALES.id),
  ])

  // Somebody else still sees the organisation — disabled, and why — rather
  // than a switch that silently lacks it; a team they are not in is absent.
  const member = peopleScopeOptions(
    { administration: 'forbidden', bound: true, isOrganizationAdmin: false, isOwner: false },
    TEAMS,
  )
  assert.deepEqual(disabled(member), [ORGANISATION_SCOPE])
  assert.match(member[0]?.unavailableReason ?? '', /organisation administrators/)
  assert.deepEqual(usable(member), [teamScopeValue(DESIGN.id)])
  assert.equal(member.some((option) => option.value === teamScopeValue(SALES.id)), false)

  // A provider that could not be asked is said, not read as a refusal — and
  // widens nothing until it answers.
  const unchecked = peopleScopeOptions(
    { administration: 'unavailable', bound: true, isOrganizationAdmin: true, isOwner: false },
    TEAMS,
  )
  assert.match(unchecked[0]?.unavailableReason ?? '', /could not be checked/)
  assert.deepEqual(usable(unchecked), [teamScopeValue(DESIGN.id)])
})

test('People on a local install: the organisation is its owner’s, every team its owner’s and admins’', () => {
  // The local roster's writes are owner-only (every one `requireOwner`), so
  // the organisation's scope follows that route, not the standing; reading a
  // team is any owner's or admin's (`GET /api/v1/identity/people?team=`).
  const localAdmin = peopleScopeOptions(
    { administration: 'allowed', bound: false, isOrganizationAdmin: true, isOwner: false },
    TEAMS,
  )
  assert.deepEqual(disabled(localAdmin), [ORGANISATION_SCOPE])
  assert.match(localAdmin[0]?.unavailableReason ?? '', /organisation owner manages the people on this install/)
  assert.deepEqual(usable(localAdmin), [teamScopeValue(DESIGN.id), teamScopeValue(SALES.id)])

  const localOwner = peopleScopeOptions(
    { administration: 'allowed', bound: false, isOrganizationAdmin: true, isOwner: true },
    TEAMS,
  )
  assert.deepEqual(usable(localOwner), [
    ORGANISATION_SCOPE, teamScopeValue(DESIGN.id), teamScopeValue(SALES.id),
  ])

  const localMember = peopleScopeOptions(
    { administration: 'forbidden', bound: false, isOrganizationAdmin: false, isOwner: false },
    TEAMS,
  )
  assert.deepEqual(usable(localMember), [teamScopeValue(DESIGN.id)])
})

test('a team page’s doorway opens the owning page at the team, or says who holds it', () => {
  assert.deepEqual(
    teamDoorway(modelScopeOptions(ADMIN, TEAMS), '/admin/models', DESIGN.id),
    { href: `/admin/models?scope=team:${DESIGN.id}` },
  )
  assert.deepEqual(
    teamDoorway(keyScopeOptions(ADMIN, TEAMS), '/admin/keys', DESIGN.id),
    { reason: 'Only the organisation owner manages keys.' },
  )
})

test('the own-computers row opens AI models only with the administration standing', () => {
  const models = teamDoorway(modelScopeOptions(ADMIN, TEAMS), '/admin/models', DESIGN.id)

  // With the standing — which on an unbound local install the server already
  // grants a local owner or admin — the row is the AI models doorway.
  assert.deepEqual(ownComputersDoorway(models, 'allowed'), models)

  // An owner or admin without it (a bound organisation whose sign-in provider
  // denies the capability) gets a greyed row that says who holds the policy,
  // never a live row into the page's refusal.
  assert.deepEqual(ownComputersDoorway(models, 'forbidden'), {
    reason: 'Only an organisation administrator sees or sets this policy.',
  })
  assert.match(
    'reason' in ownComputersDoorway(models, 'unavailable')
      ? ownComputersDoorway(models, 'unavailable').reason
      : '',
    /could not be checked/,
  )
  assert.equal('reason' in ownComputersDoorway(models, undefined), true)

  // A viewer the AI models page refuses outright hears that page's reason.
  const refused = teamDoorway(modelScopeOptions(MEMBER, TEAMS), '/admin/models', DESIGN.id)
  assert.deepEqual(ownComputersDoorway(refused, 'allowed'), refused)
})

test('an address that names no scope opens the organisation, when it is the viewer’s', () => {
  const resolution = resolveAdminScope({ options: modelScopeOptions(OWNER, TEAMS), requested: null })
  assert.equal(resolution.status, 'ready')
  assert.deepEqual(resolution.status === 'ready' ? resolution.scope : null, { kind: 'organisation' })
})

test('when the organisation is not the viewer’s, they land on a team the address will then name', () => {
  const options = modelScopeOptions(ADMIN, TEAMS)
  // The working team, when it is one of the viewer's choices…
  const preferred = resolveAdminScope({ options, preferredTeamId: SALES.id, requested: null })
  assert.equal(preferred.status, 'landing')
  assert.equal(preferred.status === 'landing' ? preferred.option.value : null, teamScopeValue(SALES.id))

  // …otherwise the first team offered. Either way it is a landing, which the
  // switch writes into the address before anything is shown under it.
  const first = resolveAdminScope({ options, preferredTeamId: 'not-a-team', requested: null })
  assert.equal(first.status === 'landing' ? first.option.value : null, teamScopeValue(DESIGN.id))
})

test('a team the address names is shown — and one it cannot be is an error, never a fall-back', () => {
  const options = modelScopeOptions(ADMIN, TEAMS)

  const named = resolveAdminScope({ options, requested: teamScopeValue(SALES.id) })
  assert.equal(named.status, 'ready')
  assert.deepEqual(named.status === 'ready' ? named.scope : null, { kind: 'team', teamId: SALES.id })

  // A team from another organisation, or a mistyped one, is not quietly
  // replaced by the organisation or the first team.
  const unknown = resolveAdminScope({ options, requested: teamScopeValue('33333333-3333-4333-8333-333333333333') })
  assert.equal(unknown.status, 'unknown')
  assert.equal(resolveAdminScope({ options, requested: '' }).status, 'unknown')

  // A scope the viewer could hold with more standing says so.
  const organisation = resolveAdminScope({ options, requested: ORGANISATION_SCOPE })
  assert.equal(organisation.status, 'unavailable')
})

test('nothing is resolved before the teams are known, and nothing usable is a refusal', () => {
  assert.equal(resolveAdminScope({ options: null, requested: null }).status, 'loading')
  assert.equal(resolveAdminScope({ failed: true, options: null, requested: null }).status, 'failed')
  const refused = resolveAdminScope({
    options: keyScopeOptions(ADMIN, TEAMS),
    requested: teamScopeValue(DESIGN.id),
  })
  assert.equal(refused.status, 'refused')
})

test('a team’s doorway into a scoped page names the team in the address', () => {
  assert.equal(
    teamScopedPath('/admin/models', DESIGN.id),
    `/admin/models?scope=team:${DESIGN.id}`,
  )
  assert.equal(
    new URLSearchParams(teamScopedPath('/admin/keys', 'a b').split('?')[1]).get('scope'),
    'team:a b',
  )
})

test('a shared mailbox’s settings open Company connections at its team’s scope', () => {
  const shared = { id: 'mbx-1', scope: 'shared' as const, source: 'mailbox' as const }
  assert.equal(
    connectedMailSettingsPath(shared, DESIGN.id),
    `/admin/connections?scope=team:${DESIGN.id}#connection-mbx-1`,
  )
  assert.equal(connectedMailSettingsPath(shared), '/admin/connections#connection-mbx-1')
  assert.equal(
    connectedMailSettingsPath({ id: 'gm-1', scope: 'personal', source: 'gmail' }, DESIGN.id),
    '/settings/accounts#connection-gm-1',
  )
})

const setting = (overrides: Partial<ResolvedSetting>): ResolvedSetting => ({
  canEdit: true,
  key: 'k',
  lockedAtScope: null,
  lockedHere: false,
  setAtScope: null,
  value: null,
  ...overrides,
})

test('a team’s inheritance reads as chips: who set it, and who locked it', () => {
  assert.deepEqual(teamInheritanceChips(undefined), [])
  assert.deepEqual(teamInheritanceChips(setting({})), [])
  assert.deepEqual(
    teamInheritanceChips(setting({ lockedAtScope: 'organization', setAtScope: 'organization', value: true }))
      .map((chip) => chip.label),
    ['Set by organisation', 'Locked by organisation'],
  )
  assert.deepEqual(
    teamInheritanceChips(setting({ lockedAtScope: 'team', setAtScope: 'team', value: 'x' }))
      .map((chip) => chip.label),
    ['Set by this team', 'Locked by this team'],
  )
  // A lock-only row pins what resolved above without setting anything.
  assert.deepEqual(
    teamInheritanceChips(setting({ lockedAtScope: 'organization' })).map((chip) => chip.label),
    ['Locked by organisation'],
  )
})

test('a gated control says which level decided, and an editable one says nothing', () => {
  // The sentence `ScopedSettingGate` shows, now one reason `InertGate` can
  // also carry for a control that is another role's — the owner-only account.
  assert.equal(scopedSettingLockReason(undefined), null)
  assert.equal(scopedSettingLockReason(setting({ canEdit: true })), null)
  assert.equal(
    scopedSettingLockReason(setting({ canEdit: false, lockedAtScope: 'organization' })),
    i18n.t('settingsGate.lockedAtScope', {
      ns: 'settings',
      scope: i18n.t('settingsGate.scopes.organization', { ns: 'settings' }),
    }),
  )
  assert.equal(
    scopedSettingLockReason(setting({ canEdit: false })),
    i18n.t('settingsGate.locked', { ns: 'settings' }),
  )
})
