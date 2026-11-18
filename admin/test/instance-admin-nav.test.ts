import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  ADMIN_NAV,
  isAdminNavGroupVisible,
  isAdminNavItemVisible,
  type AdminNavViewer,
} from '../src/layouts/admin-shell/AdminSidebarNav.js'
import {
  adminNavGroupTranslationKey,
  adminNavItemTranslationKey,
} from '../src/layouts/admin-shell/admin-nav-items.js'
import { assertTranslationCall, catalogText } from './support/localization-assertions.js'

/**
 * Instance administration is `User.superAdmin`, not "owner of the shared
 * organization". Under the old flattened single-organisation model those were
 * indistinguishable; with one `Organization` per UOA organisation an org owner
 * administers exactly one tenant, so a deployment-wide surface must not open
 * for them. System health reads worker heartbeats, queue counts and dead jobs,
 * none of which carry a tenant column.
 */

const viewer = (overrides: Partial<AdminNavViewer> = {}): AdminNavViewer => ({
  canManageOrganization: false,
  isAdmin: false,
  isOwner: false,
  isSuperAdmin: false,
  isUoaSession: false,
  ...overrides,
})

const navItem = (path: string) => {
  const item = ADMIN_NAV.flatMap((group) => group.items).find((entry) => entry.path === path)
  assert.ok(item, `no admin nav item for ${path}`)
  return item
}

const advanced = () => {
  const group = ADMIN_NAV.find((entry) => entry.id === 'advanced')
  assert.ok(group, 'no Advanced nav group')
  return group
}

test('System health and Mobile push setup are visible to the instance super-admin only', () => {
  for (const path of ['/admin/advanced/health', '/admin/advanced/push']) {
    assert.equal(isAdminNavItemVisible(navItem(path), viewer()), false, path)
    assert.equal(isAdminNavItemVisible(navItem(path), viewer({ isOwner: true })), false, path)
    assert.equal(isAdminNavItemVisible(navItem(path), viewer({ isAdmin: true })), false, path)
    assert.equal(isAdminNavItemVisible(navItem(path), viewer({ isSuperAdmin: true })), true, path)
  }
})

test('Announcements is visible to the instance super-admin only', () => {
  const announcements = navItem('/admin/advanced/announcements')
  assert.equal(isAdminNavItemVisible(announcements, viewer()), false)
  assert.equal(isAdminNavItemVisible(announcements, viewer({ isOwner: true })), false)
  assert.equal(isAdminNavItemVisible(announcements, viewer({ isSuperAdmin: true })), true)
})

test('Models and levels is the installation\'s, so only its operator sees it', () => {
  const levels = navItem('/admin/advanced/models')
  assert.equal(isAdminNavItemVisible(levels, viewer()), false)
  assert.equal(isAdminNavItemVisible(levels, viewer({ isOwner: true })), false)
  assert.equal(isAdminNavItemVisible(levels, viewer({ canManageOrganization: true, isAdmin: true })), false)
  assert.equal(isAdminNavItemVisible(levels, viewer({ isSuperAdmin: true })), true)
})

test('organisation controls stay owner-scoped while private metering is instance-only', () => {
  for (const path of [
    '/admin/usage',
  ]) {
    assert.equal(
      isAdminNavItemVisible(navItem(path), viewer({ isOwner: true })),
      true,
      `${path} must stay reachable by an org owner`,
    )
    assert.equal(
      isAdminNavItemVisible(navItem(path), viewer({ isSuperAdmin: true })),
      false,
      `${path} is organisation-scoped, so superAdmin alone must not open it`,
    )
  }
  // Reviewing public Agent Store submissions is the instance's, like pricing and telemetry.
  for (const path of [
    '/admin/advanced/pricing', '/admin/advanced/telemetry', '/admin/advanced/agent-store-review',
    '/admin/advanced/agent-templates',
    '/admin/advanced/tool-feedback', '/admin/advanced/skills', '/admin/advanced/access-rules',
  ]) {
    assert.equal(isAdminNavItemVisible(navItem(path), viewer({ isOwner: true })), false, path)
    assert.equal(isAdminNavItemVisible(navItem(path), viewer({ isSuperAdmin: true })), true, path)
  }
})

test('Super users owns platform controls separately from Advanced', () => {
  assert.deepEqual(
    ADMIN_NAV.find(group => group.id === 'superUsers')!.items.map((item) => [item.path, item.label]),
    [
      ['/admin/advanced/super-users', 'Super users'],
      ['/admin/advanced/skills', 'Skills'],
      ['/admin/advanced/access-rules', 'Access rules'],
      ['/admin/advanced/browsers', 'Cloud browsers'],
      ['/admin/advanced/pricing', 'Model pricing'],
      ['/admin/advanced/models', 'AI models'],
      ['/admin/advanced/model-profiles', 'Model profiles'],
      ['/admin/advanced/telemetry', 'Telemetry'],
      ['/admin/advanced/announcements', 'Announcements'],
      ['/admin/advanced/health', 'System health'],
      ['/admin/advanced/tool-feedback', 'System tool feedback'],
      ['/admin/advanced/agent-templates', 'Agent templates'],
      ['/admin/advanced/agent-store-review', 'Agent Store review'],
      ['/admin/advanced/safeguarding', 'Safeguarding'],
      ['/admin/advanced/push', 'Mobile push setup'],
      ['/admin/advanced/debug', 'Session debug'],
    ],
  )
  assert.deepEqual(advanced().items.map(item => item.path), ['/admin/advanced/tools'])
  assert.equal(advanced().collapsedByDefault, true)
  assert.equal(isAdminNavGroupVisible(advanced(), viewer({ isOwner: true })), true)
  assert.equal(isAdminNavGroupVisible(advanced(), viewer({ isSuperAdmin: true })), true)
  assert.equal(isAdminNavGroupVisible(advanced(), viewer({ canManageOrganization: true, isAdmin: true })), true)
  assert.equal(isAdminNavGroupVisible(advanced(), viewer()), false)
  // Session debugging is platform administration, regardless of organisation role.
  const debug = navItem('/admin/advanced/debug')
  assert.equal(isAdminNavItemVisible(debug, viewer({ isOwner: true })), false)
  assert.equal(isAdminNavItemVisible(debug, viewer({ isSuperAdmin: true })), true)
  assert.equal(isAdminNavItemVisible(debug, viewer({ isAdmin: true })), false)
  // Safeguarding is for a super user who also holds the platform safeguarding flag.
  const safeguarding = navItem('/admin/advanced/safeguarding')
  assert.equal(isAdminNavItemVisible(safeguarding, viewer({ isSuperAdmin: true })), false)
  assert.equal(isAdminNavItemVisible(safeguarding, viewer({ isOwner: true, isSafeguardingReviewer: true })), false)
  assert.equal(isAdminNavItemVisible(safeguarding, viewer({ isSuperAdmin: true, isSafeguardingReviewer: true })), true)
})

test('team admins and platform operators can reach Advanced with its independently gated contents', () => {
  assert.equal(isAdminNavItemVisible(navItem('/admin/advanced/tools'), viewer({ isSuperAdmin: true })), true)
  assert.equal(isAdminNavGroupVisible(advanced(), viewer({ canSeeTeamDanger: true })), true)
  assert.equal(isAdminNavGroupVisible(advanced(), viewer()), false)
})

test('the organisation page is also reachable by an organisation admin', () => {
  assert.equal(
    isAdminNavItemVisible(
      navItem('/admin/organisation'),
      viewer({ canManageOrganization: true, isAdmin: true }),
    ),
    true,
  )
  assert.equal(isAdminNavItemVisible(navItem('/admin/organisation'), viewer({ isAdmin: true })), false)
})

test('every current Admin navigation heading and route has a source catalog label', () => {
  for (const group of ADMIN_NAV) {
    assert.ok(catalogText('shell', adminNavGroupTranslationKey(group.id)))
    for (const item of group.items) {
      const key = adminNavItemTranslationKey(item.path)
      assert.ok(key, `missing translation key mapping for ${item.path}`)
      assert.ok(catalogText('shell', key))
    }
  }
})

test('the Agents page creation action uses its localized label', () => {
  const source = readFileSync(fileURLToPath(new URL(
    '../src/components/features/agents/AgentsList.tsx',
    import.meta.url,
  )), 'utf8')
  assertTranslationCall(source, 'agents', 'list.newAgent')
})

 test('every organisation management navigation item and group matches for owners and admins', () => {
  const owner = viewer({ canManageOrganization: true, isOwner: true })
  const admin = viewer({ canManageOrganization: true, isAdmin: true })
  for (const group of ADMIN_NAV) {
    assert.equal(isAdminNavGroupVisible(group, admin), isAdminNavGroupVisible(group, owner), group.id)
    for (const item of group.items) {
      assert.equal(isAdminNavItemVisible(item, admin), isAdminNavItemVisible(item, owner), item.path)
    }
  }
})
