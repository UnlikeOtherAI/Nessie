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
const organisationGroup = () => {
  const group = ADMIN_NAV.find((entry) => entry.id === 'organisation')
  assert.ok(group, 'no Organisation nav group')
  return group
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

test('the Organisation group renders whenever one of its items does', () => {
  // Members reach their selected team's numbers without organisation management.
  const member = viewer({ isUoaSession: true })
  assert.equal(isAdminNavGroupVisible(organisationGroup(), member), true)
  assert.deepEqual(
    organisationGroup().items
      .filter((item) => isAdminNavItemVisible(item, member))
      .map((item) => item.label),
    ['People', 'Teams'],
  )
  assert.equal(isAdminNavGroupVisible(organisationGroup(), viewer()), true)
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
  for (const path of ['/admin/advanced/tools', '/admin/keys']) {
    assert.equal(
      isAdminNavItemVisible(navItem(path), viewer({ isUoaSession: true })),
      false,
      `${path} must stay owner-only`,
    )
  }
})

test('a current UOA billing manager can reach credit limits without a local admin role', () => {
  const item = navItem('/admin/usage')
  assert.equal(isAdminNavItemVisible(item, viewer({ isUoaSession: true })), false)
  assert.equal(isAdminNavItemVisible(item, viewer({
    isUoaSession: true, canManageBilling: true,
  })), true)
})

test('the organisation items carry the gates the audience of each page needs', () => {
  const admin = viewer({ canManageOrganization: true, isAdmin: true })
  assert.deepEqual(
    organisationGroup().items
      .filter((item) => isAdminNavItemVisible(item, admin))
      .map((item) => item.label),
    [
      'Overview', 'People', 'Teams', 'Phone numbers', 'Organisation', 'AI models', 'Company connections', 'Keys',
      'Usage and limits', 'Credits and billing', 'Security',
    ],
  )
  const owner = viewer({ canManageOrganization: true, isOwner: true })
  assert.deepEqual(
    organisationGroup().items
      .filter((item) => isAdminNavItemVisible(item, owner))
      .map((item) => item.label),
    [
      'Overview', 'People', 'Teams', 'Phone numbers', 'Organisation', 'AI models', 'Company connections', 'Keys',
      'Usage and limits', 'Credits and billing', 'Security',
    ],
  )
})

test('Overview is the Organisation group’s first row, for the people who decide', () => {
  const overview = navItem('/admin/overview')
  assert.equal(organisationGroup().items[0]?.path, '/admin/overview')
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
