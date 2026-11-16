import assert from 'node:assert/strict'
import test, { before } from 'node:test'

import * as React from 'react'

import i18n from '../src/i18n/i18n.js'
import type {
  SidebarMenuGroup,
  SidebarMenuModel,
  SidebarMenuRow,
} from '../src/components/shared/sidebar-menu/model'
import { buildAdminMenuModel, type AdminMenuInput } from '../src/layouts/admin-shell/admin-menu/buildAdminMenuModel'
import { buildSettingsMenuModel } from '../src/layouts/admin-shell/admin-menu/buildSettingsMenuModel'
import {
  ADMIN_NAV,
  getAdminHomeDoorways,
  getAdminNavHome,
  isAdminNavGroupVisible,
  type AdminNavViewer,
} from '../src/layouts/admin-shell/admin-nav-items'
import { initializeTestLocalization } from './support/localization-assertions.js'

// The production Vite transform injects the JSX runtime. Node's lightweight
// tsx loader uses the classic transform for imported TSX modules.
;(globalThis as typeof globalThis & { React: typeof React }).React = React

// Who may see which page is the nav table's and is tested where it always
// was (members-nav-doorway, instance-admin-nav, personal-settings-navigation).
// What is here is what the menu makes of the table for the one sidebar menu.

before(async () => {
  await initializeTestLocalization()
})

const member: AdminNavViewer = {
  billingAvailable: false,
  canManageOrganization: false,
  isAdmin: false,
  isOwner: false,
  isSuperAdmin: false,
  isUoaSession: false,
}
const owner: AdminNavViewer = { ...member, canManageOrganization: true, isOwner: true }

const admin = (overrides: Partial<AdminMenuInput> = {}): SidebarMenuModel =>
  buildAdminMenuModel({
    failedWorkflowRuns: 0,
    pathname: '/admin/agents',
    t: i18n.getFixedT('en-GB', 'shell'),
    viewer: owner,
    ...overrides,
  })

const group = (model: SidebarMenuModel, id: string): SidebarMenuGroup => {
  const found = model.groups.find((candidate) => candidate.id === id)
  assert.ok(found, `the menu has no ${id} group`)
  return found
}

const rows = (held: SidebarMenuGroup): SidebarMenuRow[] => {
  assert.equal(held.items.status, 'ready')
  return held.items.status === 'ready'
    ? held.items.items.filter((item): item is SidebarMenuRow => item.kind === 'row')
    : []
}

const row = (model: SidebarMenuModel, groupId: string, path: string): SidebarMenuRow => {
  const found = rows(group(model, groupId)).find((candidate) => candidate.to === path)
  assert.ok(found, `${groupId} has no link ${path}`)
  return found
}

test('Admin presents flat content homes with stable labels and icons', () => {
  const model = admin()

  assert.equal(model.id, 'admin')
  assert.equal(model.frame, 'aside')
  assert.deepEqual(model.groups.map((held) => held.id), ['admin-homes'])
  assert.equal(model.label, 'Admin')
  assert.equal(model.groups[0]?.header, undefined)
  assert.deepEqual(rows(group(model, 'admin-homes')).map((held) => held.label), [
    'Agents', 'Workflows', 'Computers', 'Usage + Billing', 'Security',
    'Apps and connections', 'Profile', 'Appearance', 'People', 'AI models',
    'Clients', 'Phone numbers', 'Email addresses', 'Advanced',
  ])
  assert.deepEqual(admin({ viewer: member }).groups.map((held) => held.id), ['admin-homes'])
  const current = row(model, 'admin-homes', '/admin/agents')
  assert.deepEqual(current.leading, { icon: 'person' })
  assert.equal(row(model, 'admin-homes', '/admin/computers').selection, undefined)
  const keys = rows(group(model, 'admin-homes')).find((item) => item.id === 'admin-home-keys')
  assert.equal(keys, undefined)
})

test('Phone numbers is its own Admin row for the people who manage them, lit on every page beneath it', () => {
  const homes = (viewer: AdminNavViewer, pathname = '/admin/agents') =>
    rows(group(admin({ viewer, pathname }), 'admin-homes'))
  const phoneNumbers = homes(owner).find((held) => held.to === '/admin/phone-numbers')
  assert.deepEqual([phoneNumbers?.id, phoneNumbers?.label, phoneNumbers?.leading],
    ['admin-home-phoneNumbers', 'Phone numbers', { icon: 'phone' }])
  assert.ok(homes({ ...member, isAdmin: true }).some((held) => held.to === '/admin/phone-numbers'))
  assert.equal(homes(member).some((held) => held.to === '/admin/phone-numbers'), false)
  for (const pathname of ['/admin/phone-numbers', '/admin/phone-numbers/new', '/admin/phone-numbers/n1',
    '/admin/phone-numbers/applications/a1']) {
    assert.deepEqual(homes(owner, pathname).filter((held) => held.selection === 'current').map((held) => held.id),
      ['admin-home-phoneNumbers'], pathname)
  }
  // Not also a link at the foot of People, where it could not be found.
  assert.equal(getAdminHomeDoorways('/admin/people', owner)?.destinations
    .some((item) => item.path === '/admin/phone-numbers'), false)
})

test('Email addresses sits beside Phone numbers for the same people, lit on every page beneath it', () => {
  const homes = (viewer: AdminNavViewer, pathname = '/admin/agents') =>
    rows(group(admin({ viewer, pathname }), 'admin-homes'))
  const emailAddresses = homes(owner).find((held) => held.to === '/admin/email-addresses')
  assert.deepEqual([emailAddresses?.id, emailAddresses?.label, emailAddresses?.leading],
    ['admin-home-emailAddresses', 'Email addresses', { icon: 'mail' }])
  assert.ok(homes({ ...member, isAdmin: true }).some((held) => held.to === '/admin/email-addresses'))
  assert.equal(homes(member).some((held) => held.to === '/admin/email-addresses'), false)
  for (const pathname of ['/admin/email-addresses', '/admin/email-addresses/new',
    '/admin/email-addresses/mailbox:m1']) {
    assert.deepEqual(homes(owner, pathname).filter((held) => held.selection === 'current').map((held) => held.id),
      ['admin-home-emailAddresses'], pathname)
  }
})

test('a page is a link with its name and its mark from the library', () => {
  const model = admin()

  assert.deepEqual([row(model, 'admin-homes', '/admin/agents').label,
    row(model, 'admin-homes', '/admin/agents').to, row(model, 'admin-homes', '/admin/agents').leading],
  ['Agents', '/admin/agents', { icon: 'person' }])
  for (const held of model.groups.flatMap(rows)) {
    assert.equal(held.onSelect, undefined, held.label)
    assert.notEqual(held.leading, undefined, `${held.label} has no mark`)
  }
})

test('Super users sits directly below Advanced and owns selection for its nested pages', () => {
  const viewer = { ...owner, isSuperAdmin: true }
  const homes = (pathname: string) => rows(group(admin({ viewer, pathname }), 'admin-homes'))
  const listed = homes('/admin/advanced/super-users')
  const index = listed.findIndex(item => item.id === 'admin-home-advanced')
  assert.deepEqual([listed[index + 1]?.label, listed[index + 1]?.to],
    ['Super users', '/admin/advanced/super-users'])
  for (const path of ['/admin/advanced/super-users', '/admin/advanced/access-rules',
    '/admin/advanced/skills/one/pages/two', '/admin/advanced/tool-feedback/report']) {
    assert.deepEqual(homes(path).filter(item => item.selection === 'current').map(item => item.id),
      ['admin-home-superUsers'], path)
  }
  assert.deepEqual(homes('/admin/advanced/tools/tool').filter(item => item.selection === 'current').map(item => item.id),
    ['admin-home-advanced'])
  assert.equal(rows(group(admin(), 'admin-homes')).some(item => item.id === 'admin-home-superUsers'), false)
})

test('a page stays current on everything beneath it', () => {
  const current = (pathname: string) =>
    admin({ pathname }).groups.flatMap(rows).filter((held) => held.selection === 'current')
      .map((held) => held.id)

  assert.deepEqual(current('/admin/agents'), ['admin-home-agents'])
  assert.deepEqual(current('/admin/agents/agent-1/mailbox'), ['admin-home-agents'])
  assert.deepEqual(current('/admin/teams/team-1'), ['admin-home-people'])
  assert.deepEqual(current('/admin/personal/computers'), ['admin-home-computers'])
  assert.deepEqual(current('/admin'), [])
})

test('Workflows opens the workflows tab and carries its failed-run count', () => {
  const model = admin({ failedWorkflowRuns: 2 })

  assert.deepEqual(row(model, 'admin-homes', '/admin/automations?tab=workflows').badge, {
    count: 2,
    label: 'Failed workflow runs: 2',
    testId: 'nav-workflows-failed-count',
  })
  const alerts = model.groups.flatMap(rows).filter((held) => held.badge).map((held) => held.id)
  assert.deepEqual(alerts, ['admin-home-workflows'])
  assert.equal(row(admin({ pathname: '/admin/automations/workflows/designer' }),
    'admin-homes', '/admin/automations?tab=workflows').selection, 'current')
})

test('the native shell keeps Full refresh as the last row, under a rule of its own', () => {
  const calls: unknown[][] = []
  const model = admin({ onFullRefresh: (...args: unknown[]) => { calls.push(args) } })
  const last = model.groups.at(-1)

  assert.equal(last?.id, 'native')
  assert.equal(last?.separated, true)
  assert.equal(last?.header, undefined)
  const [refresh] = last ? rows(last) : []
  assert.deepEqual([refresh?.label, refresh?.leading], ['Full refresh', { icon: 'refresh' }])
  refresh?.onSelect?.({} as never)
  // Told it was pressed, not handed the press.
  assert.deepEqual(calls, [[]])
  assert.equal(admin().groups.some((held) => held.id === 'native'), false)
})

test('Your settings is one list under a title that does not fold', () => {
  const t = i18n.getFixedT('en-GB', 'shell')
  const model = buildSettingsMenuModel({ pathname: '/settings/profile', t, viewer: { billingAvailable: false } })

  assert.equal(model.id, 'settings')
  assert.equal(model.label, 'Your settings')
  assert.deepEqual(model.groups.map((held) => held.header), [{ collapsible: false, label: 'Your settings' }])
  const listed = rows(group(model, 'settings'))
  assert.deepEqual(listed.map((held) => held.to), [
    '/settings/profile', '/settings/notifications', '/settings/appearance', '/settings/status',
    '/settings/google', '/settings/accounts', '/settings/computers',
    '/settings/security',
  ])
  assert.deepEqual(listed.filter((held) => held.selection).map((held) => held.id), ['/settings/profile'])
  // A provider's own mark says whose something is: a picture, not a name.
  assert.ok(React.isValidElement(row(model, 'settings', '/settings/google').leading))
  assert.deepEqual(row(model, 'settings', '/settings/profile').leading, { icon: 'person' })
  const superuserModel = buildSettingsMenuModel({ pathname: '/settings', t,
    viewer: { billingAvailable: false, isSuperAdmin: true } })
  assert.equal(rows(group(superuserModel, 'settings')).some((item) => item.to === '/settings/hubspot'), false)
})

test('Personal settings never expose a member financial projection', () => {
  const t = i18n.getFixedT('en-GB', 'shell')
  const paths = (billingAvailable: boolean) =>
    rows(group(buildSettingsMenuModel({ pathname: '/settings', t, viewer: { billingAvailable } }), 'settings'))
      .map((held) => held.to)

  assert.equal(paths(false).includes('/settings/usage'), false)
  assert.equal(paths(true).includes('/settings/usage'), false)
})

test('a settings page stays current on the records opened from it', () => {
  const t = i18n.getFixedT('en-GB', 'shell')
  const model = buildSettingsMenuModel({
    pathname: '/settings/google/account-1',
    t,
    viewer: { billingAvailable: false },
  })

  assert.equal(row(model, 'settings', '/settings/google').selection, 'current')
})


test('Admin Clients keeps the former settings destinations accessible to members', () => {
  const model = admin({ viewer: member, pathname: '/comms/accounts/a1' })
  assert.equal(row(model, 'admin-homes', '/comms/accounts').label, 'Clients')
  assert.equal(row(model, 'admin-homes', '/comms/accounts').selection, 'current')
})

test('Admin route groups use vertical home doorways, and none switches scope', () => {
  const viewers: AdminNavViewer[] = [
    member,
    { ...member, billingAvailable: true },
    owner,
    { ...member, isAdmin: true },
    { ...member, isSuperAdmin: true, isAdmin: true, canManageOrganization: true },
  ]
  // No group switches between a personal and an organisation copy of a page: Security is one page.
  assert.deepEqual(ADMIN_NAV.filter((group) => group.navigationMode).map((group) => group.id), ['agents'])

  for (const viewer of viewers) {
    const model = admin({ viewer })
    const menuHomes = rows(group(model, 'admin-homes')).map((item) => item.to)
    for (const section of ADMIN_NAV.filter((candidate) => isAdminNavGroupVisible(candidate, viewer))) {
      const home = getAdminNavHome(section, viewer)
      assert.ok(home, `visible ${section.id} group has no home`)
      assert.ok(menuHomes?.includes(`${home.path}${section.homeSearch ?? ''}`),
        `menu omitted ${section.id}'s selected home`)
      const links = getAdminHomeDoorways(home.path, viewer)
      assert.deepEqual(links?.destinations.map((item) => item.path) ?? [],
        section.navigationMode
          ? []
          // A destination whose content is a section of the home itself is
          // not also a row under it.
          : section.items.filter((item) => item.path !== home.path && !item.embeddedInHome
            && (item.parentPath ?? home.path) === home.path
            && (item.visibleTo ? item.visibleTo(viewer) : !item.organizationAdminOnly
              || viewer.isOwner || viewer.isAdmin)).map((item) => item.path),
        `${section.id} home links must match the visible nav destinations`)
      for (const destination of links?.destinations ?? []) {
        const nested = getAdminHomeDoorways(destination.path, viewer)
        assert.ok((nested?.destinations ?? []).every((item) => item.parentPath === destination.path),
          `${destination.path} may render only its own nested destinations`)
      }
    }
  }
})
