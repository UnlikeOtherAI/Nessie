import assert from 'node:assert/strict'
import test from 'node:test'

import * as React from 'react'

import i18n from '../src/i18n/i18n.js'
import { isSidebarBranch, type SidebarMenuModel, type SidebarMenuRow } from '../src/components/shared/sidebar-menu/model'
import { buildClientsMenuModel, type ClientsMenuInput } from '../src/layouts/admin-shell/clients-menu/buildClientsMenuModel'
import type { ClientsMenuCalendars } from '../src/layouts/admin-shell/clients-menu/calendars-menu-group'

// Node's tsx loader uses the classic JSX transform for imported TSX modules.
;(globalThis as typeof globalThis & { React: typeof React }).React = React

const calendars: ClientsMenuCalendars = {
  accounts: [{ id: 'account-1', account: 'me@example.test' }],
  calendars: [{ id: 'calendar-1', name: 'Holidays' }, { id: 'calendar-2', name: null }],
  labels: { mine: 'Your days', shifts: 'Shifts', team: 'Team', title: 'Calendars', unnamed: 'Your calendar' },
  readerId: 'reader-1',
}

const build = (overrides: Partial<ClientsMenuInput> = {}): SidebarMenuModel => buildClientsMenuModel({
  accounts: [],
  calendars,
  counts: undefined,
  onAddChannel: () => undefined,
  onCreateContact: () => undefined,
  onCreateList: () => undefined,
  onDeleteList: () => undefined,
  outbox: {
    counts: { scheduled: 0, sent: 0, skipped: 0, to_review: 0, with_agent: 0 },
    t: i18n.getFixedT('en-GB', 'commsOutbox'),
  },
  pathname: '/comms/dashboard',
  search: '',
  t: { comms: i18n.getFixedT('en-GB', 'comms') },
  teamOpenCounts: {},
  teams: [],
  ...overrides,
})

const rows = (model: SidebarMenuModel): SidebarMenuRow[] => {
  const held = model.groups.find((group) => group.id === 'calendars')?.items
  assert.ok(held && !isSidebarBranch(held) && held.status === 'ready')
  return held.items.filter((item): item is SidebarMenuRow => item.kind === 'row')
}

test('Calendars sits immediately above Outbox in Clients', () => {
  const model = build()
  const ids = model.groups.map((group) => group.id)
  assert.equal(ids[ids.indexOf('calendars') + 1], 'outbox')
  const group = model.groups.find((held) => held.id === 'calendars')
  assert.equal(group?.domId, 'sidebar-nav-calendars')
  assert.deepEqual(group?.header, { label: 'Calendars' })
})

test('Calendars lists the page\'s parts, the reader\'s accounts and each calendar, each opening its own address', () => {
  assert.deepEqual(rows(build()).map((row) => [row.label, row.to, row.selection]), [
    ['Your days', '/calendar', undefined],
    ['Team', '/calendar?tab=team', undefined],
    ['Shifts', '/calendar?tab=shifts', undefined],
    ['me@example.test', '/calendar?tab=team&account=account-1&view=week&people=reader-1', undefined],
    ['Holidays', '/calendar?tab=team&calendar=calendar-1&view=week', undefined],
    // A person's own calendar kept in Nessie has no name of its own.
    ['Your calendar', '/calendar?tab=team&calendar=calendar-2&view=week', undefined],
  ])
})

test('only the calendar view on screen is current', () => {
  const selection = (pathname: string, search: string) => rows(build({ pathname, search })).map((row) => row.selection)
  const only = (index: number) => Array.from({ length: 6 }, (_, at) => (at === index ? 'current' : undefined))
  assert.deepEqual(selection('/calendar', ''), only(0))
  assert.deepEqual(selection('/calendar', '?tab=team'), only(1))
  assert.deepEqual(selection('/calendar', '?tab=shifts&view=month'), only(2))
  assert.deepEqual(selection('/calendar', '?account=account-1&view=week'), only(3))
  assert.deepEqual(selection('/calendar', '?tab=team&calendar=calendar-1'), only(4))
  // Off the page nothing is current, whatever the address carries.
  assert.ok(selection('/comms/inbox', '?calendar=calendar-1').every((held) => held === undefined))
})
