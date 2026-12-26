import assert from 'node:assert/strict'
import test, { before } from 'node:test'

import * as React from 'react'

import i18n from '../src/i18n/i18n.js'
import {
  isSidebarBranch,
  type SidebarMenuGroup,
  type SidebarMenuItem,
  type SidebarMenuRow,
} from '../src/components/shared/sidebar-menu/model'
import { buildChannelsMenuInboxGroup } from '../src/layouts/admin-shell/channels-menu/buildChannelsMenuInboxGroup'
import type { ChannelsMenuInput, LiveInboxMenuContext } from '../src/layouts/admin-shell/channels-menu/input'
import { initializeTestLocalization } from './support/localization-assertions.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

before(async () => {
  await initializeTestLocalization()
})

const makeInput = (overrides: Partial<ChannelsMenuInput> = {}): ChannelsMenuInput => ({
  attentionCountByProjectId: new Map(),
  collapsedProjectIds: new Set(),
  getPresence: () => null,
  markReadAction: (_scope, count) => ({
    disabled: count === 0, icon: 'check', id: 'mark-all-read', label: 'Mark all as read', onPress: () => {},
  }),
  navigationStyle: 'tree',
  onNavigateAgent: () => {},
  onNavigateChannel: () => {},
  onNavigateDm: () => {},
  onNavigateNewConversation: () => {},
  onNavigateProject: () => {},
  onNavigateThreads: () => {},
  onNavigateUnreadMessages: () => {},
  onOpenCreateChannel: () => {},
  onOpenCreateProject: () => {},
  onOpenPersonalAssistant: () => {},
  onOpenProjectSettings: () => {},
  onToggleArchivedChannels: () => {},
  onToggleStar: () => {},
  openFromMenu: () => {},
  pathname: '/channels/inbox',
  personalAssistantAgent: null,
  personalAssistantBootstrapping: false,
  personalAssistantUnreadCount: 0,
  picture: 20,
  selectedThreadId: null,
  sidebarAgentDms: [],
  sidebarGroupDms: [],
  sidebarPeople: [],
  sidebarProductAssistants: [],
  standaloneChannels: [],
  starredAgentIds: new Set(),
  starredChannelIds: new Set(),
  starredProjectIds: new Set(),
  starredUserIds: new Set(),
  t: {
    agents: i18n.getFixedT('en-GB', 'agents'),
    common: i18n.getFixedT('en-GB', 'common'),
    conversations: i18n.getFixedT('en-GB', 'agentConversations'),
    shell: i18n.getFixedT('en-GB', 'shell'),
  },
  teamIdByProjectId: new Map(),
  threadsUnreadCount: 0,
  token: null,
  touch: false,
  unreadCountByChannelId: new Map(),
  unreadMessageCount: 0,
  visibleSidebarProjects: [],
  visibleStarredEntries: [],
  ...overrides,
})

const makeLiveInbox = (
  direct: NonNullable<LiveInboxMenuContext['unread']>['direct'],
): LiveInboxMenuContext => ({
  activeRoute: { allInboxes: false, inboxOverview: true, threads: false, unread: false },
  mailAccounts: [],
  mailSummary: undefined,
  markInboxPending: false,
  markInboxScopeRead: () => {},
  onComposeMail: () => {},
  onOpenMailConnections: () => {},
  onOpenPath: () => {},
  onReconnectMail: () => {},
  tMail: i18n.getFixedT('en-GB', 'mailConnections'),
  unread: {
    direct,
    directUnreadTotal: direct.reduce((sum, entry) => sum + entry.unreadCount, 0),
    projects: [],
    projectsUnreadTotal: 0,
    shared: [],
    sharedUnreadTotal: 0,
    threadsUnreadTotal: 0,
  },
})

const rowsOf = (held: SidebarMenuGroup['items'] | SidebarMenuRow['children']): SidebarMenuRow[] => {
  assert.ok(held && !isSidebarBranch(held) && held.status === 'ready')
  return held.items.filter((item: SidebarMenuItem): item is SidebarMenuRow => item.kind === 'row')
}

test('Channels > INBOX > Direct resolves human DM participant name instead of Direct Message', () => {
  const dmChannelId = '00000000-0000-4000-8000-000000000051'
  const otherDmChannelId = '00000000-0000-4000-8000-000000000052'
  const group = buildChannelsMenuInboxGroup({
    input: makeInput({
      sidebarPeople: [
        { dmChannelId, id: 'user-owner', label: 'Ondra Rafaj' },
      ],
    }),
    liveInbox: makeLiveInbox([
      {
        channelId: dmChannelId,
        href: `/channels/${dmChannelId}`,
        label: 'Direct Message',
        lastMessageAt: '2026-12-20T18:00:00.000Z',
        preview: 'Hey there',
        unreadCount: 1,
      },
      {
        channelId: otherDmChannelId,
        href: `/channels/${otherDmChannelId}`,
        label: 'QA Support Member',
        lastMessageAt: '2026-12-20T18:01:00.000Z',
        preview: 'Follow up',
        unreadCount: 2,
      },
    ]),
    unreadBadge: (count) => (count > 0 ? { label: `Unread (${count})`, text: String(count) } : undefined),
  })

  const topRows = rowsOf(group.items)
  const directGroup = topRows.find((row) => row.id === 'inbox:direct')
  assert.ok(directGroup, 'inbox:direct row must render when directUnread > 0')
  const directRows = rowsOf(directGroup.children)
  assert.deepEqual(
    directRows.map((row) => ({ id: row.id, label: row.label, unread: row.unread })),
    [
      { id: `inbox:direct:${dmChannelId}`, label: 'Ondra Rafaj', unread: 1 },
      { id: `inbox:direct:${otherDmChannelId}`, label: 'QA Support Member', unread: 2 },
    ],
  )
})
