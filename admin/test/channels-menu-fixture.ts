import assert from 'node:assert/strict'
import { before } from 'node:test'
import * as React from 'react'
import { isValidElement, type ReactElement } from 'react'
import i18n from '../src/i18n/i18n.js'
import {
  isSidebarBranch,
  type SidebarMenuGroup,
  type SidebarMenuItem,
  type SidebarMenuModel,
  type SidebarMenuRow,
} from '../src/components/shared/sidebar-menu/model'
import { buildChannelsMenuModel, type ChannelsMenuInput } from '../src/layouts/admin-shell/channels-menu/buildChannelsMenuModel'
import type { AgentRecord, ChannelRecord } from '../src/lib/api-client'
import type { SidebarProject } from '../src/layouts/admin-shell/types'
import { initializeTestLocalization } from './support/localization-assertions.js'

// The production Vite transform injects the JSX runtime. Node's lightweight
// tsx loader uses the classic transform for imported TSX modules.
;(globalThis as typeof globalThis & { React: typeof React }).React = React

// What the Channels menu holds is a function of what the shell knows
// (docs/plans/2026-09-28-sidebar-menu-component.md → "What each surface
// sees"), so it is asserted here as data, without drawing it.

before(async () => {
  await initializeTestLocalization()
})

export const channel = (id: string, extra: Partial<ChannelRecord> = {}): ChannelRecord =>
  ({ id, label: id, unreadCount: 0, visibility: 'public', ...extra }) as unknown as ChannelRecord

export const project = (id: string, channels: ChannelRecord[] = []): SidebarProject =>
  ({ channels, id, name: `Project ${id}` }) as unknown as SidebarProject

export const agent = (id: string, extra: Partial<AgentRecord> = {}): AgentRecord =>
  ({ id, name: `Agent ${id}`, role: '', ...extra }) as unknown as AgentRecord

export const assistant = agent('pa', { agentKind: 'personal_assistant' })

export type Calls = Array<[string, ...unknown[]]>

export const build = (overrides: Partial<ChannelsMenuInput> = {}, calls: Calls = []): SidebarMenuModel => {
  const record = (name: string) => (...args: unknown[]) => { calls.push([name, ...args]) }
  return buildChannelsMenuModel({
    attentionCountByProjectId: new Map(),
    collapsedProjectIds: new Set(),
    getPresence: () => null,
    openFromMenu: record('openFromMenu'),
    onNavigateAgent: record('agent'),
    onNavigateChannel: record('channel'),
    onNavigateDm: record('dm'),
    onNavigateNewConversation: record('newConversation'),
    onNavigateProject: record('project'),
    onNavigateThreads: record('threads'),
    onNavigateUnreadMessages: record('unreadMessages'),
    onOpenCreateChannel: record('createChannel'),
    onOpenCreateProject: record('createProject'),
    onOpenPersonalAssistant: record('personalAssistant'),
    onOpenProjectSettings: record('projectSettings'),
    onToggleStar: record('star'),
    // Tree: an agent's conversations hang under its row. Classic is asserted on its own.
    navigationStyle: 'tree',
    pathname: '/channels/elsewhere',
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
      channels: i18n.getFixedT('en-GB', 'channels'),
      common: i18n.getFixedT('en-GB', 'common'),
      conversations: i18n.getFixedT('en-GB', 'agentConversations'),
      shell: i18n.getFixedT('en-GB', 'shell'),
    },
    teamIdByProjectId: new Map(),
    threadsUnreadCount: 0,
    token: null,
    touch: false,
    unreadCountByChannelId: new Map(),
    unreadDirectMessageCount: 0,
    visibleSidebarProjects: [],
    visibleStarredEntries: [],
    ...overrides,
  })
}

export const group = (model: SidebarMenuModel, id: string): SidebarMenuGroup => {
  const found = model.groups.find((candidate) => candidate.id === id)
  assert.ok(found, `the menu has no ${id} group`)
  return found
}

export const itemsOf = (held: SidebarMenuGroup['items'] | SidebarMenuRow['children']): SidebarMenuItem[] => {
  assert.ok(held && !isSidebarBranch(held) && held.status === 'ready', 'the list is there to read')
  return held.items
}

export const rows = (model: SidebarMenuModel, id: string): SidebarMenuRow[] =>
  itemsOf(group(model, id).items).filter((item): item is SidebarMenuRow => item.kind === 'row')

export const row = (model: SidebarMenuModel, groupId: string, rowId: string): SidebarMenuRow => {
  const found = rows(model, groupId).find((candidate) => candidate.id === rowId)
  assert.ok(found, `${groupId} has no row ${rowId}`)
  return found
}

export const notes = (items: SidebarMenuItem[]): string[] =>
  items.flatMap((item) => (item.kind === 'note' ? [item.text] : []))

export const element = (node: unknown): ReactElement<Record<string, unknown>> => {
  assert.ok(isValidElement(node), 'a drawn thing was expected')
  return node as ReactElement<Record<string, unknown>>
}

export const people: ChannelsMenuInput['sidebarPeople'] = [
  { dmChannelId: 'dm-jakub', id: 'jakub', label: 'Jakub' },
  { dmChannelId: 'dm-me', id: 'me', isViewer: true, label: 'Ondrej' },
  { id: 'new', label: 'Somebody new' },
]

export const directMessages: Partial<ChannelsMenuInput> = {
  personalAssistantAgent: assistant,
  personalAssistantChannelId: 'dm-pa',
  sidebarAgentDms: [
    { agentId: 'cto', dmChannelId: 'dm-cto', id: 'cto', label: 'CTO' },
    { agentId: null, dmChannelId: 'dm-external', id: 'external', label: 'External' },
  ],
  sidebarGroupDms: [{ dmChannelId: 'dm-group', label: 'Ada, Grace' }],
  sidebarPeople: people,
  sidebarProductAssistants: [
    { agentId: 'signal', dmChannelId: 'dm-signal', label: 'DeepSignal', productSlug: 'deep-signal' },
  ],
}
