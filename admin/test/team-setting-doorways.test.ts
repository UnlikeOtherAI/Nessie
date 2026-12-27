import assert from 'node:assert/strict'
import test from 'node:test'
import { NATIVE_ADMIN_PAGES } from '@nessie/screen-bar'
import { matchSurface } from '../src/navigation/surfaces.js'
import i18n, { initializeLocalization } from '../src/i18n/i18n.js'

import {
  connectionsDoorway,
  documentSharingDoorway,
  keysDoorway,
  modelsDoorway,
  ownComputersDoorway,
  portraitsDoorway,
  timeZoneDoorway,
} from '../src/pages/settings/team/team-setting-doorways.js'
import { teamInheritanceChips } from '../src/components/features/settings/setting-inheritance.js'
import { scopedSettingLockReason } from '../src/components/features/settings/ScopedSettingGate.js'
import { connectedMailSettingsPath } from '../src/facades/mail/settings-path.js'
import { accountKeys } from '../src/facades/accounts/keys.js'
import type { ResolvedSetting } from '../src/facades/settings/hooks.js'

await initializeLocalization()
await i18n.changeLanguage('en-GB')

// A team's Overrides tab opens the page that owns each setting. Those pages
// show the organisation's value and the working team's together, with no
// choice of whose to show, so a row carries no team in its address.

const DESIGN = { id: '11111111-1111-4111-8111-111111111111' }
const SALES = { id: '22222222-2222-4222-8222-222222222222' }

test('a team page’s row opens the page that owns the setting, or says who holds it', () => {
  // No team in the address: each page shows the organisation's and the working team's together.
  assert.deepEqual(modelsDoorway(true), { href: '/admin/models' })
  assert.deepEqual(connectionsDoorway(true), { href: '/admin/connections' })
  assert.deepEqual(keysDoorway(true), { href: '/admin/keys' })
  assert.match('reason' in modelsDoorway(false) ? modelsDoorway(false).reason : '', /organisation owner or admin/)
  assert.match('reason' in connectionsDoorway(false) ? connectionsDoorway(false).reason : '', /owners and admins/)
  assert.match('reason' in keysDoorway(false) ? keysDoorway(false).reason : '', /organisation owner/)
})

test('the time zone row opens the same profile as native and all Overrides links resolve directly', () => {
  assert.deepEqual(timeZoneDoorway(true), { href: NATIVE_ADMIN_PAGES.organisation })
  const refused = timeZoneDoorway(false)
  assert.ok('reason' in refused)
  assert.match(refused.reason, /organisation owners and admins/)
  for (const target of [
    modelsDoorway(true), ownComputersDoorway(modelsDoorway(true), 'allowed'), connectionsDoorway(true),
    keysDoorway(true), timeZoneDoorway(true), portraitsDoorway(), documentSharingDoorway('allowed'),
  ]) {
    assert.ok('href' in target)
    const surface = matchSurface(target.href)?.surface
    assert.ok(surface, target.href)
    assert.notEqual(surface.type, 'redirect', target.href)
  }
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
