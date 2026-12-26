import assert from 'node:assert/strict'
import test from 'node:test'

import * as React from 'react'

import type { SidebarMenuRow } from '../src/components/shared/sidebar-menu/model'
import { archivedChannelRows } from '../src/layouts/admin-shell/channels-menu/archived-channels'
import type { ChannelRecord } from '../src/lib/api-client'

// The production Vite transform injects the JSX runtime. Node's lightweight
// tsx loader uses the classic transform for imported TSX modules.
;(globalThis as typeof globalThis & { React: typeof React }).React = React

const room = (id: string, extra: Partial<ChannelRecord> = {}): ChannelRecord => ({
  archivedAt: '2026-12-01T00:00:00.000Z', dashboardId: null, id, label: id, projectId: 'project-1',
  projectName: 'Delivery', scope: 'project', systemChannelType: null, type: 'standard', visibility: 'public',
  ...extra,
}) as unknown as ChannelRecord

test('Archived channels lists the archived rooms by name and opens them', () => {
  const opened: string[] = []
  const rows = archivedChannelRows([
    room('zulu'),
    room('live', { archivedAt: null }),
    room('direct', { type: 'dm' }),
    room('board', { dashboardId: 'dashboard-1' }),
    room('clients', { scope: 'clients' }),
    room('alpha', { scope: 'standalone' }),
  ], {
    currentChannelId: 'zulu',
    onNavigateChannel: (id) => opened.push(id),
    protectedLabel: 'Protected channel',
  }) as SidebarMenuRow[]

  assert.deepEqual(rows.map((row) => row.label), ['alpha', 'zulu'])
  // A project's room says whose it is; a shared one has no project to name.
  assert.deepEqual(rows.map((row) => row.hint), [undefined, 'Delivery'])
  assert.deepEqual(rows.map((row) => row.selection), [undefined, 'current'])
  rows[0]?.onSelect?.(undefined as never)
  assert.deepEqual(opened, ['alpha'])
})
