import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ADMIN_NAV,
  isAdminNavGroupVisible,
  isAdminNavItemActive,
  isAdminNavItemVisible,
  type AdminNavViewer,
} from '../src/layouts/admin-shell/AdminSidebarNav.js'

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

const peopleItem = () => navItem('/admin/people')

test('UOA team readers reach the billing home without organisation management authority', () => {
  const reader = viewer({ isUoaSession: true, canReadTeamUsage: true, canManageBilling: false })
  assert.equal(isAdminNavItemVisible(navItem('/admin/billing'), reader), true)
  assert.equal(isAdminNavItemVisible(navItem('/admin/billing'), viewer({ isAdmin: true })), false)
  assert.equal(isAdminNavItemVisible(navItem('/admin/usage'), reader), false)
})

const peopleGroup = () => {
  const group = ADMIN_NAV.find((entry) => entry.id === 'people')
  assert.ok(group, 'no People nav group')
  return group
}
const group = (id: string) => {
  const found = ADMIN_NAV.find((entry) => entry.id === id)
  assert.ok(found, `no ${id} nav group`)
  return found
}

test('a UOA session shows People to every active member, who reads their own teams', () => {
  assert.equal(isAdminNavItemVisible(peopleItem(), viewer({ isUoaSession: true })), true)
  assert.equal(
    isAdminNavItemVisible(peopleItem(), viewer({ canManageOrganization: true, isUoaSession: true })),
    true,
  )
})

test('a local session keeps People to the owner or an organisation administrator', () => {
  assert.equal(isAdminNavItemVisible(peopleItem(), viewer()), false)
  assert.equal(isAdminNavItemVisible(peopleItem(), viewer({ isOwner: true })), true)
  assert.equal(isAdminNavItemVisible(peopleItem(), viewer({ canManageOrganization: true })), true)
})

test('the People group renders whenever one of its items does', () => {
  // A plain member on an SSO session sees the roster and their team under the People category.
  const member = viewer({ isUoaSession: true })
  assert.equal(isAdminNavGroupVisible(peopleGroup(), member), true)
  assert.deepEqual(
    peopleGroup().items
      .filter((item) => isAdminNavItemVisible(item, member))
      .map((item) => item.label),
    ['People', 'Teams'],
  )
  // Teams is everyone's, so the group shows on a local session too; the numbers stay an owner's or admin's.
  assert.equal(isAdminNavGroupVisible(peopleGroup(), viewer()), true)
  assert.equal(isAdminNavItemVisible(navItem('/admin/teams'), viewer()), true)
  assert.equal(isAdminNavItemVisible(navItem('/admin/phone-numbers'), viewer()), false)
})

test('the UOA session flag widens only People', () => {
  const widened = ADMIN_NAV.flatMap((group) => group.items).filter(
    (item) =>
      !isAdminNavItemVisible(item, viewer())
      && isAdminNavItemVisible(item, viewer({ isUoaSession: true })),
  )

  assert.deepEqual(
    widened.map((item) => item.path).sort(),
    ['/admin/people'],
  )
})

test('private operator items stay owner-only on a UOA session', () => {
  for (const path of ['/admin/advanced/tools']) {
    assert.equal(
      isAdminNavItemVisible(navItem(path), viewer({ isUoaSession: true })),
      false,
      `${path} must stay owner-only`,
    )
  }
})

test('Security is everybody’s: one page, with the organisation’s parts for the people who run it', () => {
  // A person's own keys, programs and devices are on it, so the doorway is not an administrator's.
  assert.equal(isAdminNavItemVisible(navItem('/admin/security'), viewer({ isUoaSession: true })), true)
  assert.equal(isAdminNavItemVisible(navItem('/admin/security'), viewer({ isOwner: true })), true)
})

test('a current UOA billing manager can reach credit limits without a local admin role', () => {
  const item = navItem('/admin/usage')
  assert.equal(isAdminNavItemVisible(item, viewer({ isUoaSession: true })), false)
  assert.equal(isAdminNavItemVisible(item, viewer({
    isUoaSession: true, canManageBilling: true,
  })), true)
})

test('organisation destinations keep their existing entitlement gates under content headings', () => {
  const admin = viewer({ canManageOrganization: true, isAdmin: true, canManageBilling: true })
  const organisationPaths = new Set([
    '/admin/people', '/admin/overview', '/admin/teams', '/admin/organisation', '/admin/models',
    '/admin/connections', '/admin/usage', '/admin/billing', '/admin/security',
  ])
  const visibleOrganisationPaths = (who: AdminNavViewer) => ADMIN_NAV.flatMap((entry) => entry.items)
    .filter((item) => organisationPaths.has(item.path) && isAdminNavItemVisible(item, who))
    .map((item) => item.path)

  assert.deepEqual(
    visibleOrganisationPaths(admin),
    [
      '/admin/billing', '/admin/usage', '/admin/security', '/admin/connections', '/admin/people',
      '/admin/overview', '/admin/teams', '/admin/organisation', '/admin/models',
    ],
  )
  const owner = viewer({ canManageOrganization: true, isOwner: true, canManageBilling: true })
  assert.deepEqual(
    visibleOrganisationPaths(owner),
    [
      '/admin/billing', '/admin/usage', '/admin/security', '/admin/connections', '/admin/people',
      '/admin/overview', '/admin/teams', '/admin/organisation', '/admin/models',
    ],
  )
})

test('Overview remains available in the People category for the people who decide', () => {
  const overview = navItem('/admin/overview')
  // People is the group's home; Overview is a row beneath it.
  assert.equal(group('people').items[0]?.path, '/admin/people')
  assert.equal(group('people').items.includes(overview), true)
  assert.equal(isAdminNavItemVisible(overview, viewer({ isOwner: true })), true)
  assert.equal(isAdminNavItemVisible(overview, viewer({ isAdmin: true })), true)
  // The sign-in provider's administration standing, without a local admin role.
  assert.equal(isAdminNavItemVisible(overview, viewer({ canManageOrganization: true, isUoaSession: true })), true)
  // A member has nothing to decide there, on either kind of session.
  assert.equal(isAdminNavItemVisible(overview, viewer({ isUoaSession: true })), false)
  assert.equal(isAdminNavItemVisible(overview, viewer()), false)
})

test('a team page keeps Teams active, and People owns its own route', () => {
  assert.equal(isAdminNavItemActive(navItem('/admin/teams'), '/admin/teams/team-1'), true)
  assert.equal(isAdminNavItemActive(navItem('/admin/people'), '/admin/people'), true)
  assert.equal(isAdminNavItemActive(navItem('/admin/teams'), '/admin/people'), false)
})
