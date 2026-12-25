import assert from 'node:assert/strict'
import test from 'node:test'
import { ADMIN_NAV, isAdminNavItemVisible } from '../src/layouts/admin-shell/admin-nav-items'
import { SETTINGS_NAV, isSettingsNavItemVisible, isSettingsPathVisible } from '../src/layouts/admin-shell/settings-nav-items'
import { personalSettingsPath } from '../src/navigation/personal-settings-path'
import { activeNavSection } from '../src/navigation/nav-items'
import { surfaceParent, surfaceRootPath, surfaceSeedChain } from '../src/navigation/surface-lookup'

const member = {
  isAdmin: false, isOwner: false, isSuperAdmin: false,
  canManageOrganization: false, isUoaSession: false,
}

test('personal destinations live under their content and share the account-menu catalog', () => {
  const items = ADMIN_NAV.flatMap((group) => group.items)
  const personalPaths = SETTINGS_NAV.map(({ path }) => personalSettingsPath(path, '/admin/personal/profile'))
  const singleComputersHome = personalSettingsPath('/settings/computers', '/admin/personal/profile')
  // Security is one Admin page for everybody, so it has no personal doorway beside it either.
  const singleSecurityHome = personalSettingsPath('/settings/security', '/admin/personal/profile')
  const shared = [singleComputersHome, singleSecurityHome]
  assert.deepEqual(
    items.filter(({ path }) => personalPaths.includes(path)).map(({ path }) => path).sort(),
    personalPaths.filter((path) => !shared.includes(path)).sort(),
  )
  assert.equal(items.some(({ path }) => path === '/admin/security'), true)
  for (const path of personalPaths) {
    const item = items.find((candidate) => candidate.path === path)!
    if (shared.includes(path)) continue
    assert.equal(item.scopeHint, 'personal')
    assert.equal(isAdminNavItemVisible(item, member),
      !item.path.endsWith('/usage') && !item.path.endsWith('/hubspot'))
    assert.equal(isAdminNavItemVisible(item, {
      ...member, billingAvailable: true, isSuperAdmin: path.endsWith('/hubspot'),
    }), true)
    assert.equal(surfaceRootPath(item.path), '/admin')
    assert.equal(surfaceParent(item.path)?.pathname, '/admin')
    assert.equal(activeNavSection(item.path), 'admin')
  }
  assert.equal(items.some(({ path }) => path === singleComputersHome), false,
    'Computers is one shared list in Admin; do not duplicate it with a Personal doorway')
  assert.equal(personalSettingsPath('/settings/computers', '/admin/personal/profile'), singleComputersHome,
    'the existing personal Computers URL remains routable for its account-menu doorway')
  assert.equal(surfaceRootPath(singleComputersHome), '/admin')
  assert.equal(surfaceParent(singleComputersHome)?.pathname, '/admin')
  assert.equal(activeNavSection(singleComputersHome), 'admin')
})

test('all existing Admin destinations appear once in the new content groups', () => {
  const personalPaths = SETTINGS_NAV
    .map(({ path }) => personalSettingsPath(path, '/admin/personal/profile'))
    .filter((path) => path !== '/admin/personal/computers' && path !== '/admin/personal/security')
  const existingAdminPaths = [
    '/admin/agents', '/admin/agent-store', '/admin/site-agents', '/admin/apps', '/admin/computers', '/admin/automations',
    '/admin/overview', '/admin/people', '/admin/teams', '/admin/phone-numbers', '/admin/email-addresses',
    '/admin/organisation', '/admin/enterprise', '/admin/finance',
    '/admin/models', '/admin/connections', '/admin/usage', '/admin/billing',
    '/admin/security', '/admin/advanced/tools', '/admin/advanced/super-users',
    '/admin/advanced/access-rules', '/admin/advanced/skills',
    '/admin/advanced/pricing', '/admin/advanced/models', '/admin/advanced/model-profiles',
    '/admin/advanced/telemetry', '/admin/advanced/announcements',
    '/admin/advanced/health', '/admin/advanced/tool-feedback', '/admin/advanced/agent-templates',
    '/admin/advanced/agent-store-review', '/admin/advanced/safeguarding',
    '/admin/advanced/push', '/admin/advanced/debug', '/admin/advanced/browsers',
    '/comms/accounts', '/comms/saved-replies', '/comms/email-tracking', '/comms/crm-settings', '/comms/sales-lifecycle', '/comms/translation-settings',
  ]
  const paths = ADMIN_NAV.flatMap((group) => group.items.map((item) => item.path))
  assert.equal(new Set(paths).size, paths.length, 'every destination has one menu doorway')
  assert.deepEqual(paths.slice().sort(), [...personalPaths, ...existingAdminPaths].sort())
})

test('Enterprise is visible only to UOA organisation administrators', () => {
  const enterprise = ADMIN_NAV.flatMap(group => group.items).find(item => item.path === '/admin/enterprise')
  assert.ok(enterprise)
  assert.equal(isAdminNavItemVisible(enterprise, { ...member, canManageOrganization: true, isUoaSession: true }), true)
  assert.equal(isAdminNavItemVisible(enterprise, { ...member, isUoaSession: true, isOwner: true }), false)
  assert.equal(isAdminNavItemVisible(enterprise, { ...member, isUoaSession: true, isAdmin: true }), false)
  assert.equal(isAdminNavItemVisible(enterprise, { ...member, canManageOrganization: true }), false)
})

test('nested personal pages preserve their sidebar through links, cold starts and Back', () => {
  for (const nested of ['google/comms:one', 'accounts/mailbox:one', 'status/one', 'security/programs/one']) {
    const page = nested.split('/')[0]
    const parent = page === 'security' ? 'security?tab=programs' : page
    const standalone = '/settings/' + nested
    const admin = personalSettingsPath(standalone, '/admin/personal/profile')
    // Admin has one Security page: a person's own credential goes back to its Nessie MCP tab.
    const adminParent = page === 'security' ? '/admin/security?tab=programs' : '/admin/personal/' + parent
    assert.equal(surfaceParent(admin)?.pathname, adminParent)
    assert.deepEqual(surfaceSeedChain(admin), [adminParent, '/admin'])
    assert.equal(surfaceParent(standalone)?.pathname, '/settings/' + parent)
    assert.equal(personalSettingsPath(standalone, '/settings/profile'), standalone)
    assert.equal(activeNavSection(standalone), null)
  }
  assert.equal(personalSettingsPath('/settings/accounts?tab=mail#row', '/admin/personal/google'),
    '/admin/personal/accounts?tab=mail#row')
  assert.equal(personalSettingsPath('/admin/security', '/admin/personal/profile'), '/admin/security')
})

test('a guest of the team has their own account pages and no work accounts or computers', () => {
  const guest = { billingAvailable: true, guest: true }
  assert.deepEqual(SETTINGS_NAV.filter((item) => isSettingsNavItemVisible(item, guest)).map(({ path }) => path), [
    '/settings/profile', '/settings/notifications', '/settings/appearance', '/settings/status', '/settings/security',
  ])
  for (const path of ['/settings/google', '/settings/google/one', '/settings/accounts', '/settings/computers/one']) {
    assert.equal(isSettingsPathVisible(path, guest), false)
    assert.equal(isSettingsPathVisible(path, { billingAvailable: true }), true)
  }
  assert.equal(isSettingsPathVisible('/settings', guest), true)
  assert.equal(isSettingsPathVisible('/settings/security/programs/one', guest), true)
})

test('an app somebody was asked to connect returns to whatever asked, else to Connected accounts', () => {
  const path = '/settings/apps/t3-code'
  assert.equal(surfaceRootPath(path), '/settings')
  assert.equal(activeNavSection(path), activeNavSection('/settings/accounts'))
  assert.equal(surfaceParent(path)?.pathname, '/settings/accounts')
  assert.equal(isSettingsPathVisible(path, { billingAvailable: false, guest: true }), true)
})
