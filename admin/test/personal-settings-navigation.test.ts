import assert from 'node:assert/strict'
import test from 'node:test'
import { ADMIN_NAV, isAdminNavItemVisible } from '../src/layouts/admin-shell/admin-nav-items'
import { SETTINGS_NAV } from '../src/layouts/admin-shell/settings-nav-items'
import { personalSettingsPath } from '../src/navigation/personal-settings-path'
import { activeNavSection } from '../src/navigation/nav-items'
import { surfaceParent, surfaceRootPath, surfaceSeedChain } from '../src/navigation/surface-lookup'

const member = {
  isAdmin: false, isOwner: false, isSuperAdmin: false,
  canManageOrganization: false, isUoaSession: false,
}

test('Personal sits between Agents and Organisation and shares the account-menu catalog', () => {
  assert.deepEqual(ADMIN_NAV.map(({ id }) => id), ['agents', 'clients', 'personal', 'organisation', 'advanced'])
  const personal = ADMIN_NAV.find(({ id }) => id === 'personal')!
  assert.deepEqual(personal.items.map(({ path }) => path),
    SETTINGS_NAV.map(({ path }) => personalSettingsPath(path, '/admin/personal/profile')))
  for (const item of personal.items) {
    assert.equal(isAdminNavItemVisible(item, member), !item.path.endsWith('/usage'))
    assert.equal(isAdminNavItemVisible(item, { ...member, billingAvailable: true }), true)
    assert.equal(surfaceRootPath(item.path), '/admin')
    assert.equal(surfaceParent(item.path)?.pathname, '/admin')
    assert.equal(activeNavSection(item.path), 'admin')
  }
})

test('nested personal pages preserve their sidebar through links, cold starts and Back', () => {
  for (const nested of ['google/comms:one', 'accounts/mailbox:one', 'status/one', 'security/programs/one']) {
    const page = nested.split('/')[0]
    const standalone = '/settings/' + nested
    const admin = personalSettingsPath(standalone, '/admin/personal/profile')
    assert.equal(surfaceParent(admin)?.pathname, '/admin/personal/' + page)
    assert.deepEqual(surfaceSeedChain(admin), ['/admin/personal/' + page, '/admin'])
    assert.equal(surfaceParent(standalone)?.pathname, '/settings/' + page)
    assert.equal(personalSettingsPath(standalone, '/settings/profile'), standalone)
    assert.equal(activeNavSection(standalone), null)
  }
  assert.equal(personalSettingsPath('/settings/accounts?tab=mail#row', '/admin/personal/google'),
    '/admin/personal/accounts?tab=mail#row')
  assert.equal(personalSettingsPath('/admin/security', '/admin/personal/profile'), '/admin/security')
})
