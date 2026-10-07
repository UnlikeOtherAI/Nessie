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
import type { AdminNavViewer } from '../src/layouts/admin-shell/admin-nav-items'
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
  const found = rows(group(model, groupId)).find((candidate) => candidate.id === path)
  assert.ok(found, `${groupId} has no row ${path}`)
  return found
}

test('Admin lists content groups and keeps the active group open', () => {
  const model = admin()

  assert.equal(model.id, 'admin')
  assert.equal(model.frame, 'aside')
  assert.deepEqual(model.groups.map((held) => held.id), [
    'agents', 'computers', 'billing', 'security', 'keys', 'connections',
    'preferences', 'people', 'models', 'usage', 'clients', 'advanced',
  ])
  assert.deepEqual(
    model.groups.map((held) => held.header?.label),
    ['Agents', 'Computers', 'Billing', 'Security', 'Access keys', 'Apps and connections',
      'Preferences', 'People', 'AI models', 'Usage and limits', 'Client tools', 'Advanced'],
  )
  assert.equal(group(model, 'agents').header?.startsCollapsed, false)
  assert.equal(group(model, 'computers').header?.startsCollapsed, true)
  assert.deepEqual(admin({ viewer: member }).groups.map((held) => held.id), [
    'agents', 'computers', 'security', 'keys', 'connections', 'preferences', 'clients',
  ])
  assert.equal(row(model, 'computers', '/admin/computers').hint, undefined)
  assert.equal(row(model, 'keys', '/admin/keys').hint, 'Team · organisation')
  assert.equal(row(model, 'people', '/admin/people').hint, undefined)
  assert.equal(row(model, 'people', '/admin/teams').hint, undefined)
  assert.equal(row(model, 'people', '/admin/organisation').hint, undefined)
  assert.equal(row(model, 'models', '/admin/models').hint, undefined)
})

test('a page is a link with its name and its mark from the library', () => {
  const model = admin()

  assert.deepEqual(
    rows(group(model, 'agents')).map((held) => [held.label, held.to, held.leading]),
    [
      ['Agents', '/admin/agents', { icon: 'person' }],
      ['Agent Store', '/admin/agent-store', { icon: 'agentStore' }],
      ['Automations', '/admin/automations', { icon: 'automations' }],
    ],
  )
  for (const held of model.groups.flatMap(rows)) {
    assert.equal(held.onSelect, undefined, held.label)
    assert.notEqual(held.leading, undefined, `${held.label} has no mark`)
  }
})

test('a page stays current on everything beneath it', () => {
  const current = (pathname: string) =>
    admin({ pathname }).groups.flatMap(rows).filter((held) => held.selection === 'current')
      .map((held) => held.id)

  assert.deepEqual(current('/admin/agents'), ['/admin/agents'])
  // An agent's page, its designer and its mailbox keep Agents lit.
  assert.deepEqual(current('/admin/agents/agent-1/mailbox'), ['/admin/agents'])
  assert.deepEqual(current('/admin/teams/team-1'), ['/admin/teams'])
  assert.deepEqual(current('/admin/personal/computers'), ['/admin/computers'])
  assert.deepEqual(current('/admin'), [])
})

test('Automations says how many workflow runs failed, and nothing else carries an alert', () => {
  const model = admin({ failedWorkflowRuns: 2 })

  assert.deepEqual(row(model, 'agents', '/admin/automations').badge, {
    count: 2,
    label: 'Failed workflow runs: 2',
    testId: 'nav-workflows-failed-count',
  })
  const alerts = model.groups.flatMap(rows).filter((held) => held.badge).map((held) => held.id)
  assert.deepEqual(alerts, ['/admin/automations'])
})

test('content sections start folded except for the section containing the current page', () => {
  assert.equal(group(admin(), 'advanced').header?.startsCollapsed, true)
  assert.equal(
    group(admin({ pathname: '/admin/advanced/tools' }), 'advanced').header?.startsCollapsed,
    false,
  )
  for (const id of ['agents', 'computers', 'billing', 'security', 'keys', 'connections', 'preferences', 'people', 'models', 'usage', 'clients']) {
    const active = id === 'agents'
    assert.equal(group(admin(), id).header?.startsCollapsed, !active, id)
  }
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
    '/settings/google', '/settings/hubspot', '/settings/accounts', '/settings/computers',
    '/settings/keys', '/settings/security',
  ])
  assert.deepEqual(listed.filter((held) => held.selection).map((held) => held.id), ['/settings/profile'])
  // A provider's own mark says whose something is: a picture, not a name.
  assert.ok(React.isValidElement(row(model, 'settings', '/settings/google').leading))
  assert.deepEqual(row(model, 'settings', '/settings/profile').leading, { icon: 'person' })
})

test('Usage is offered only where the billing service answers for this person', () => {
  const t = i18n.getFixedT('en-GB', 'shell')
  const paths = (billingAvailable: boolean) =>
    rows(group(buildSettingsMenuModel({ pathname: '/settings', t, viewer: { billingAvailable } }), 'settings'))
      .map((held) => held.to)

  assert.equal(paths(false).includes('/settings/usage'), false)
  assert.equal(paths(true).includes('/settings/usage'), true)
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
  assert.deepEqual(rows(group(admin({ viewer: member }), 'clients')).map((held) => [held.label, held.to]), [
    ['Channels', '/comms/accounts'], ['Saved replies', '/comms/saved-replies'],
    ['Customer records', '/comms/crm-settings'],
  ])
  assert.equal(row(admin({ pathname: '/comms/accounts/a1' }), 'clients', '/comms/accounts').selection, 'current')
})
