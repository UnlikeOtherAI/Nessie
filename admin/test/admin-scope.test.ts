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
import { peopleScopeOptions } from '../src/facades/admin-scope/entitlements.js'
import {
  connectionsDoorway,
  keysDoorway,
  modelsDoorway,
  ownComputersDoorway,
} from '../src/pages/settings/team/team-setting-doorways.js'
import { teamInheritanceChips } from '../src/components/features/settings/setting-inheritance.js'
import { scopedSettingLockReason } from '../src/components/features/settings/ScopedSettingGate.js'
import { connectedMailSettingsPath } from '../src/facades/mail/settings-path.js'
import { accountKeys } from '../src/facades/accounts/keys.js'
import type { ResolvedSetting } from '../src/facades/settings/hooks.js'

await initializeLocalization()
await i18n.changeLanguage('en-GB')

// People's scope switch: the scopes it offers are decided by the API gate each
// one carries, never by the team the session is in; the address always names
// the target of a write; and a team the address names but the page does not
// offer is an error rather than a quiet fall-back. AI models, Keys and Company
// connections have no switch — each is one page for the organisation and the
// working team together — so a team page's rows into them carry no team.

const DESIGN = { id: '11111111-1111-4111-8111-111111111111', name: 'Design', viewerIsMember: true }
const SALES = { id: '22222222-2222-4222-8222-222222222222', name: 'Sales', viewerIsMember: false }
const TEAMS = [DESIGN, SALES]

/** An install's owner or admin: the organisation and every team are theirs. */
const MANAGER_OPTIONS = peopleScopeOptions({ administration: 'allowed', bound: false, isOrganizationAdmin: true }, TEAMS)

const usable = (options: readonly AdminScopeOption[]) =>
  options.filter((option) => !option.unavailableReason).map((option) => option.value)

const disabled = (options: readonly AdminScopeOption[]) =>
  options.filter((option) => option.unavailableReason).map((option) => option.value)

test('People: the organisation and every team for its administrators, a member’s own teams for them', () => {
  // `GET /api/people?team=` answers any team for the organisation's
  // administrators, so the switch offers every team, not just theirs.
  const administrator = peopleScopeOptions(
    { administration: 'allowed', bound: true, isOrganizationAdmin: false, },
    TEAMS,
  )
  assert.deepEqual(usable(administrator), [
    ORGANISATION_SCOPE, teamScopeValue(DESIGN.id), teamScopeValue(SALES.id),
  ])

  // Somebody else still sees the organisation — disabled, and why — rather
  // than a switch that silently lacks it; a team they are not in is absent.
  const member = peopleScopeOptions(
    { administration: 'forbidden', bound: true, isOrganizationAdmin: false, },
    TEAMS,
  )
  assert.deepEqual(disabled(member), [ORGANISATION_SCOPE])
  assert.match(member[0]?.unavailableReason ?? '', /organisation administrators/)
  assert.deepEqual(usable(member), [teamScopeValue(DESIGN.id)])
  assert.equal(member.some((option) => option.value === teamScopeValue(SALES.id)), false)

  // A provider that could not be asked is said, not read as a refusal — and
  // widens nothing until it answers.
  const unchecked = peopleScopeOptions(
    { administration: 'unavailable', bound: true, isOrganizationAdmin: true, },
    TEAMS,
  )
  assert.match(unchecked[0]?.unavailableReason ?? '', /could not be checked/)
  assert.deepEqual(usable(unchecked), [teamScopeValue(DESIGN.id)])
})

test('People on a local install: owners and admins manage the same scopes', () => {
  const localAdmin = peopleScopeOptions(
    { administration: 'allowed', bound: false, isOrganizationAdmin: true, },
    TEAMS,
  )
  assert.deepEqual(disabled(localAdmin), [])
  assert.deepEqual(usable(localAdmin), [ORGANISATION_SCOPE, teamScopeValue(DESIGN.id), teamScopeValue(SALES.id)])

  const localOwner = peopleScopeOptions(
    { administration: 'allowed', bound: false, isOrganizationAdmin: true, },
    TEAMS,
  )
  assert.deepEqual(usable(localOwner), [
    ORGANISATION_SCOPE, teamScopeValue(DESIGN.id), teamScopeValue(SALES.id),
  ])

  const localMember = peopleScopeOptions(
    { administration: 'forbidden', bound: false, isOrganizationAdmin: false, },
    TEAMS,
  )
  assert.deepEqual(usable(localMember), [teamScopeValue(DESIGN.id)])
})

test('a team page’s row opens the page that owns the setting, or says who holds it', () => {
  // No team in the address: each page shows the organisation's and the working team's together.
  assert.deepEqual(modelsDoorway(true), { href: '/admin/models' })
  assert.deepEqual(connectionsDoorway(true), { href: '/admin/connections' })
  assert.deepEqual(keysDoorway(true), { href: '/admin/keys' })
  assert.match('reason' in modelsDoorway(false) ? modelsDoorway(false).reason : '', /organisation owner or admin/)
  assert.match('reason' in connectionsDoorway(false) ? connectionsDoorway(false).reason : '', /owners and admins/)
  assert.match('reason' in keysDoorway(false) ? keysDoorway(false).reason : '', /organisation owner/)
})

test('the own-computers row opens AI models only with the administration standing', () => {
  const models = modelsDoorway(true)

  // With the standing — which on an unbound local install the server already
  // grants a local owner or admin — the row is the AI models doorway.
  assert.deepEqual(ownComputersDoorway(models, 'allowed'), models)

  // An owner or admin without it (a bound organisation whose sign-in provider
  // denies the capability) gets a greyed row that says who holds the policy,
  // never a live row into a control they are not shown.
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

  // A viewer who does not choose AI models hears that page's reason.
  const refused = modelsDoorway(false)
  assert.deepEqual(ownComputersDoorway(refused, 'allowed'), refused)
})

test('an address that names no scope opens the organisation, when it is the viewer’s', () => {
  const resolution = resolveAdminScope({ options: MANAGER_OPTIONS, requested: null })
  assert.equal(resolution.status, 'ready')
  assert.deepEqual(resolution.status === 'ready' ? resolution.scope : null, { kind: 'organisation' })
})

test('when the organisation is not the viewer’s, they land on a team the address will then name', () => {
  const options = peopleScopeOptions(
    { administration: 'forbidden', bound: true, isOrganizationAdmin: false },
    TEAMS.map((team) => ({ ...team, viewerIsMember: true })),
  )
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
  const options = MANAGER_OPTIONS

  const named = resolveAdminScope({ options, requested: teamScopeValue(SALES.id) })
  assert.equal(named.status, 'ready')
  assert.deepEqual(named.status === 'ready' ? named.scope : null, { kind: 'team', teamId: SALES.id })

  // A team from another organisation, or a mistyped one, is not quietly
  // replaced by the organisation or the first team.
  const unknown = resolveAdminScope({ options, requested: teamScopeValue('33333333-3333-4333-8333-333333333333') })
  assert.equal(unknown.status, 'unknown')
  assert.equal(resolveAdminScope({ options, requested: '' }).status, 'unknown')

  // Organisation management is available to an admin too.
  const organisation = resolveAdminScope({ options, requested: ORGANISATION_SCOPE })
  assert.equal(organisation.status, 'ready')
})

test('nothing is resolved before the teams are known, and nothing usable is a refusal', () => {
  assert.equal(resolveAdminScope({ options: null, requested: null }).status, 'loading')
  assert.equal(resolveAdminScope({ failed: true, options: null, requested: null }).status, 'failed')
  // Somebody who neither manages the install nor is in any of its teams.
  const refused = resolveAdminScope({
    options: peopleScopeOptions({ administration: 'forbidden', bound: false, isOrganizationAdmin: false }, [SALES]),
    requested: teamScopeValue(SALES.id),
  })
  assert.equal(refused.status, 'refused')
})

test('the organisation opens before the teams arrive; a team or a landing waits for them', () => {
  // People's organisation choice needs only the organisation summary, so its
  // roster starts without the team list, which is a provider read per team.
  const administrator = peopleScopeOptions({ administration: 'allowed', bound: true, isOrganizationAdmin: true }, [])
  const organisation = resolveAdminScope({ complete: false, options: administrator, requested: null })
  assert.deepEqual(organisation.status === 'ready' ? organisation.scope : null, { kind: 'organisation' })
  assert.equal(
    resolveAdminScope({ complete: false, options: administrator, requested: ORGANISATION_SCOPE }).status,
    'ready',
  )

  // A team the address names is not "unknown" merely because the list is not in yet.
  assert.equal(
    resolveAdminScope({ complete: false, options: administrator, requested: teamScopeValue(SALES.id) }).status,
    'loading',
  )

  // Somebody the organisation is not open to lands on a team, which needs the
  // list; it is never a refusal while the teams are still loading.
  const member = peopleScopeOptions({ administration: 'forbidden', bound: true, isOrganizationAdmin: false }, [])
  assert.equal(resolveAdminScope({ complete: false, options: member, requested: null }).status, 'loading')
})

test('a team’s doorway into People names the team in the address', () => {
  assert.equal(
    teamScopedPath('/admin/people', DESIGN.id),
    `/admin/people?scope=team:${DESIGN.id}`,
  )
  assert.equal(
    new URLSearchParams(teamScopedPath('/admin/people', 'a b').split('?')[1]).get('scope'),
    'team:a b',
  )
})

test('mail settings open the canonical account detail without an ambient scope override', () => {
  const shared = { id: 'mbx-1', scope: 'shared' as const, source: 'mailbox' as const }
  assert.equal(
    connectedMailSettingsPath(shared),
    '/admin/connections/mailbox:mbx-1',
  )
  assert.equal(
    connectedMailSettingsPath({ id: 'gm-1', scope: 'personal', source: 'gmail' }),
    '/settings/accounts/comms:gm-1',
  )
  assert.equal(connectedMailSettingsPath({ ...shared, scope: 'personal' }), '/settings/accounts/mailbox:mbx-1')
  // The same private mailbox can have distinct policies in two selected teams.
  // Its canonical route does not override the viewer, and its policy cache must not cross teams.
  assert.deepEqual(accountKeys.mailAutomation('mailbox:mbx-1', DESIGN.id),
    ['accounts', 'mail-automation', DESIGN.id, 'mailbox:mbx-1'])
  assert.notDeepEqual(accountKeys.mailAutomation('mailbox:mbx-1', DESIGN.id),
    accountKeys.mailAutomation('mailbox:mbx-1', SALES.id))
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
