import assert from 'node:assert/strict'
import test, { before } from 'node:test'

import * as React from 'react'

import i18n from '../src/i18n/i18n.js'
import { navigationItemWaiting, sectionAttentionCounts } from '../src/facades/alerts/section-attention.js'
import { isSidebarBranch, type SidebarMenuItem, type SidebarMenuModel, type SidebarMenuRow } from '../src/components/shared/sidebar-menu/model'
import { buildClientsMenuModel } from '../src/layouts/admin-shell/clients-menu/buildClientsMenuModel'
import { buildDevMenuModel } from '../src/components/features/dev/buildDevMenuModel'
import { groupDevTasks, type DevTask } from '../src/lib/dev-work'
import { initializeTestLocalization } from './support/localization-assertions.js'

// Node's tsx loader uses the classic JSX transform for imported TSX modules.
;(globalThis as typeof globalThis & { React: typeof React }).React = React

before(async () => {
  await initializeTestLocalization()
})

const NO_ALERTS = {
  assignedWork: { projects: {}, total: 0 },
  knowledge: { projects: {}, total: 0 },
}

test('Clients and Dev say on their buttons what waits there, and add to the icon total', () => {
  const counts = sectionAttentionCounts([{ unreadCount: 2 }], NO_ALERTS, { comms: 3, dev: 1 })
  assert.deepEqual(counts.badges, { channels: 2, comms: 3, dev: 1, knowledge: 0, projects: 0 })
  assert.equal(counts.total, 6)
  // The rail, the phone tab bar and the native tabs all read the button's number this way.
  assert.equal(navigationItemWaiting(counts, { id: 'comms' }), 3)
  assert.equal(navigationItemWaiting(counts, { id: 'dev' }), 1)
})

test('a section whose count has not been read, or is not the reader’s, says nothing', () => {
  const counts = sectionAttentionCounts([], NO_ALERTS, { comms: undefined })
  assert.equal(navigationItemWaiting(counts, { id: 'comms' }), 0)
  assert.equal(navigationItemWaiting(counts, { id: 'dev' }), 0)
  assert.equal(counts.total, 0)
})

const rowsOf = (held: readonly SidebarMenuItem[]): SidebarMenuRow[] => held.flatMap((item): SidebarMenuRow[] => {
  if (item.kind === 'row') {
    const children = item.children
    return [item, ...(children && !isSidebarBranch(children) && children.status === 'ready'
      ? rowsOf(children.items) : [])]
  }
  return item.kind === 'fold' && item.children.status === 'ready' ? rowsOf(item.children.items) : []
})
const allRows = (model: SidebarMenuModel): SidebarMenuRow[] => model.groups.flatMap((group) => (
  !isSidebarBranch(group.items) && group.items.status === 'ready' ? rowsOf(group.items.items) : []))
const row = (model: SidebarMenuModel, id: string): SidebarMenuRow => {
  const found = allRows(model).find((candidate) => candidate.id === id)
  assert.ok(found, `no row ${id}`)
  return found
}

const clients = (unreadSubmissions?: number) => buildClientsMenuModel({
  accounts: [], counts: undefined, onConnectMailbox: () => undefined, onCreateContact: () => undefined,
  onCreateList: () => undefined, onDeleteList: () => undefined, pathname: '/comms/inbox', search: '',
  t: { comms: i18n.getFixedT('en-GB', 'comms') }, teamOpenCounts: {}, teams: [], unreadSubmissions,
})

test('the Contact forms row badges the messages nobody in the team has opened', () => {
  assert.deepEqual(row(clients(4), 'contacts:forms').badge, {
    count: 4, label: '4 unread contact form messages', testId: 'clients-contact-forms-unread',
  })
  assert.equal(row(clients(0), 'contacts:forms').badge, undefined)
  assert.equal(row(clients(), 'contacts:forms').badge, undefined)
})

const task = (id: string, overrides: Partial<DevTask> = {}): DevTask => ({
  agent: 'codex', computer: 'Studio', computerId: 'studio', existing: false, id, pending: null, root: 'work',
  shared: false, stage: 'running', status: 'working', title: id, totalCostUsd: null, turn: 1,
  updatedAt: '2026-11-16T10:00:00.000Z', ...overrides,
})
const waiting = (answerable: boolean) => ({ answerable, count: 2, kind: 'approval' as const,
  since: '2026-11-16T09:00:00.000Z' })

test('a computer row badges its sessions that wait on the reader’s answer, one per session', () => {
  const tasks = [
    task('mine', { pending: waiting(true), stage: 'attention' }),
    task('mine-too', { pending: waiting(true), stage: 'attention' }),
    task('elsewhere', { pending: waiting(false), stage: 'attention' }),
    task('theirs', { pending: waiting(true), shared: true, stage: 'attention' }),
    task('laptop', { computerId: 'laptop', pending: waiting(true), stage: 'attention' }),
    task('busy'),
  ]
  const model = buildDevMenuModel({
    computers: [{ id: 'studio', name: 'Studio', running: 6, status: 'online' },
      { id: 'idle', name: 'Idle', running: 0, status: 'online' }],
    computerPath: (id) => `/dev/computers/${id}`, computersState: { status: 'ready' }, currentComputerId: null,
    currentTaskId: null, since: () => 'now', state: { status: 'ready' },
    t: i18n.getFixedT('en-GB', 'dev'), tasks: groupDevTasks(tasks),
  })
  assert.deepEqual(row(model, 'dev-computer-studio').badge, {
    count: 2, label: '2 sessions waiting for your answer', testId: 'dev-computer-waiting-studio',
  })
  assert.equal(row(model, 'dev-computer-idle').badge, undefined)
})
