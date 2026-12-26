import assert from 'node:assert/strict'
import test, { before } from 'node:test'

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
import { GroupDmSidebarLabel } from '../src/layouts/admin-shell/GroupDmSidebarLabel'
import {
  agentOfRoom,
  buildChannelsMenuModel,
  type ChannelsMenuInput,
} from '../src/layouts/admin-shell/channels-menu/buildChannelsMenuModel'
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

const channel = (id: string, extra: Partial<ChannelRecord> = {}): ChannelRecord =>
  ({ id, label: id, unreadCount: 0, visibility: 'public', ...extra }) as unknown as ChannelRecord

const project = (id: string, channels: ChannelRecord[] = []): SidebarProject =>
  ({ channels, id, name: `Project ${id}` }) as unknown as SidebarProject

const agent = (id: string, extra: Partial<AgentRecord> = {}): AgentRecord =>
  ({ id, name: `Agent ${id}`, role: '', ...extra }) as unknown as AgentRecord

const assistant = agent('pa', { agentKind: 'personal_assistant' })

type Calls = Array<[string, ...unknown[]]>

const build = (overrides: Partial<ChannelsMenuInput> = {}, calls: Calls = []): SidebarMenuModel => {
  const record = (name: string) => (...args: unknown[]) => { calls.push([name, ...args]) }
  return buildChannelsMenuModel({
    attentionCountByProjectId: new Map(),
    collapsedProjectIds: new Set(),
    getPresence: () => null,
    openFromMenu: record('openFromMenu'),
    markReadAction: (_scope, count) => ({
        disabled: count === 0, icon: 'check', id: 'mark-all-read', label: 'Mark all as read', onPress: () => {},
      }),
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
    onToggleArchivedChannels: record('toggleArchived'),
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
}

const group = (model: SidebarMenuModel, id: string): SidebarMenuGroup => {
  const found = model.groups.find((candidate) => candidate.id === id)
  assert.ok(found, `the menu has no ${id} group`)
  return found
}

const itemsOf = (held: SidebarMenuGroup['items'] | SidebarMenuRow['children']): SidebarMenuItem[] => {
  assert.ok(held && !isSidebarBranch(held) && held.status === 'ready', 'the list is there to read')
  return held.items
}

const rows = (model: SidebarMenuModel, id: string): SidebarMenuRow[] =>
  itemsOf(group(model, id).items).filter((item): item is SidebarMenuRow => item.kind === 'row')

const row = (model: SidebarMenuModel, groupId: string, rowId: string): SidebarMenuRow => {
  const found = rows(model, groupId).find((candidate) => candidate.id === rowId)
  assert.ok(found, `${groupId} has no row ${rowId}`)
  return found
}

const notes = (items: SidebarMenuItem[]): string[] =>
  items.flatMap((item) => (item.kind === 'note' ? [item.text] : []))

const element = (node: unknown): ReactElement<Record<string, unknown>> => {
  assert.ok(isValidElement(node), 'a drawn thing was expected')
  return node as ReactElement<Record<string, unknown>>
}

test('the menu is the Channels list the shells already find', () => {
  const model = build()

  assert.equal(model.id, 'channels')
  assert.equal(model.frame, 'aside')
  // One scroller for every route in the section, so its remembered position
  // needs a constant key (docs/navigation/overview.md §4.13).
  assert.equal(model.scrollKey, 'sidebar:channel-list')
})

test('Inbox heads the menu, above Starred', () => {
  const model = build({
    threadsUnreadCount: 3,
    unreadMessageCount: 2,
    visibleStarredEntries: [{ channel: channel('starred'), type: 'channel' }],
  })

  assert.deepEqual(model.groups.map((held) => held.id), ['inbox', 'starred', 'projects', 'channels', 'dms', 'archived'])
  assert.equal(group(model, 'inbox').header?.label, 'Inbox')
  assert.equal(group(model, 'inbox').header?.collapsible, true)
  assert.deepEqual(rows(model, 'inbox').map((held) => held.label), ['Threads', 'Unread messages'])
  assert.equal(row(model, 'inbox', 'threads').unread, 3)
  assert.equal(row(model, 'inbox', 'unread-messages').unread, 2)
})

test('Threads and Unread messages are current on both canonical and legacy paths', () => {
  assert.equal(row(build({ pathname: '/threads' }), 'inbox', 'threads').selection, 'current')
  assert.equal(row(build({ pathname: '/channels/inbox/threads' }), 'inbox', 'threads').selection, 'current')
  assert.equal(row(build({ pathname: '/threads' }), 'inbox', 'unread-messages').selection, undefined)
  assert.equal(
    row(build({ pathname: '/unread-messages' }), 'inbox', 'unread-messages').selection,
    'current',
  )
  assert.equal(
    row(build({ pathname: '/channels/inbox/unread' }), 'inbox', 'unread-messages').selection,
    'current',
  )
})

test('live inbox routes and suppresses Connect email until mail accounts settle', () => {
  const opened: string[] = []
  const tMail = i18n.getFixedT('en-GB', 'mailConnections')
  const baseInbox = {
    activeRoute: { allInboxes: false, inboxOverview: false, threads: false, unread: false },
    mailAccounts: [],
    mailSummary: undefined,
    markInboxPending: false,
    markInboxScopeRead: () => {},
    onComposeMail: () => {},
    onOpenMailConnections: () => {},
    onOpenPath: (path: string) => { opened.push(path) },
    onReconnectMail: () => {},
    tMail,
    unread: {
      direct: [{ channelId: 'dm-1', href: '/channels/dm-1', label: 'Ada', lastMessageAt: '', preview: 'Hi', unreadCount: 2 }],
      directUnreadTotal: 2,
      projects: [{
        channels: [{ channelId: 'ch-p1', href: '/channels/ch-p1', label: 'build', lastMessageAt: '', preview: 'Ok', unreadCount: 1 }],
        icon: null,
        name: 'Alpha',
        projectId: 'proj-1',
        unreadCount: 1,
      }],
      projectsUnreadTotal: 1,
      shared: [{ channelId: 'ch-s1', href: '/channels/ch-s1', label: 'general', lastMessageAt: '', preview: 'Yo', unreadCount: 3 }],
      sharedUnreadTotal: 3,
      threadsUnreadTotal: 0,
    },
  }

  const pendingModel = build({ inbox: { ...baseInbox, mailAccountsPending: true } })
  assert.equal(rows(pendingModel, 'inbox').some((held) => held.id === 'inbox:connect-email'), false)

  const errorModel = build({ inbox: { ...baseInbox, mailAccountsError: true } })
  assert.equal(rows(errorModel, 'inbox').some((held) => held.id === 'inbox:connect-email'), false)

  const directModel = build({
    inbox: {
      ...baseInbox,
      activeRoute: { ...baseInbox.activeRoute, direct: true },
    },
  })
  assert.equal(rows(directModel, 'inbox').some((held) => held.id === 'inbox:connect-email'), true)
  assert.equal(row(directModel, 'inbox', 'inbox:direct').selection, 'current')
  assert.equal(row(directModel, 'inbox', 'inbox:projects').selection, undefined)
  assert.equal(row(directModel, 'inbox', 'inbox:shared').selection, undefined)

  const projectModel = build({
    inbox: {
      ...baseInbox,
      activeRoute: { ...baseInbox.activeRoute, projectId: 'proj-1' },
    },
  })
  assert.equal(row(projectModel, 'inbox', 'inbox:projects').selection, 'ancestor')
  const projRows = itemsOf(row(projectModel, 'inbox', 'inbox:projects').children) as SidebarMenuRow[]
  assert.equal(projRows[0]?.selection, 'current')
  projRows[0]?.onSelect()
  row(directModel, 'inbox', 'inbox:direct').onSelect()
  row(directModel, 'inbox', 'inbox:shared').onSelect()
  assert.deepEqual(opened, ['/channels/inbox/projects/proj-1', '/channels/inbox/direct', '/channels/inbox/shared'])
})

test('Starred is left out when nothing is starred', () => {
  assert.deepEqual(build().groups.map((held) => held.id), ['inbox', 'projects', 'channels', 'dms', 'archived'])
})

test('the sections keep the ids things outside the menu find them by', () => {
  const model = build({ visibleStarredEntries: [{ channel: channel('starred'), type: 'channel' }] })

  assert.deepEqual(
    model.groups.map((held) => held.domId),
    ['sidebar-nav-inbox', 'sidebar-nav-starred', 'sidebar-nav-projects', 'sidebar-nav-channels',
      'sidebar-nav-direct-messages', 'sidebar-nav-archived'],
  )
  assert.equal(group(model, 'starred').header?.icon, 'star')
})

test('Archived channels is a folded row under the sections that opens on a press', () => {
  const calls: Calls = []
  const archived = group(build({}, calls), 'archived')
  const [held] = itemsOf(archived.items) as SidebarMenuRow[]

  assert.equal(held?.label, 'Archived channels')
  assert.equal(held?.expansion?.mode, 'toggle')
  assert.ok(held?.expansion?.mode === 'toggle' && held.expansion.startsExpanded === false)
  // Loaded when opened, not with the menu.
  assert.ok(held?.children && isSidebarBranch(held.children))
  held?.onSelect?.(undefined as never)
  assert.deepEqual(calls, [['toggleArchived']])
})

test('every section’s add is the library’s plus and opens what it names', () => {
  const calls: Calls = []
  const model = build({}, calls)
  const action = (id: string) => {
    const held = group(model, id).header?.action
    assert.ok(held, `${id} has an add`)
    return held
  }

  for (const id of ['projects', 'channels', 'dms']) assert.equal(action(id).icon, 'plus', id)
  assert.equal(action('projects').label, 'Create project')
  assert.equal(action('channels').label, 'Create channel')
  // The recipient-addressed composer, not an invitation and not Settings.
  assert.equal(action('dms').label, 'Start new chat')

  action('projects').onPress()
  action('channels').onPress()
  action('dms').onPress()
  assert.deepEqual(calls, [
    ['createProject'],
    ['createChannel', { scope: 'standalone' }],
    ['newConversation'],
  ])
})

test('the organisation-wide channel section names its shared scope', () => {
  assert.equal(group(build(), 'channels').header?.label, 'Shared channels')
  assert.equal(group(build(), 'dms').header?.label, 'Direct messages')
})

test('an empty section says so where its rows would be', () => {
  const empty = build({ visibleSidebarProjects: [project('bare')] })

  assert.deepEqual(notes(itemsOf(group(build(), 'projects').items)), [
    'There are no projects in this team yet.',
  ])
  assert.deepEqual(notes(itemsOf(group(build(), 'channels').items)), [
    'There are no shared channels yet.',
  ])
  assert.deepEqual(notes(itemsOf(row(empty, 'projects', 'project:bare').children)), [
    'There are no channels yet.',
  ])
})

test('a section with rows in it says nothing extra', () => {
  const model = build({
    standaloneChannels: [channel('general')],
    visibleSidebarProjects: [project('delivery', [channel('design')])],
  })

  assert.deepEqual(notes(itemsOf(group(model, 'channels').items)), [])
  assert.deepEqual(notes(itemsOf(group(model, 'projects').items)), [])
  assert.deepEqual(notes(itemsOf(row(model, 'projects', 'project:delivery').children)), [])
})

test('a project’s menu adds a channel and opens its Settings, and nothing else', () => {
  const calls: Calls = []
  const model = build({
    teamIdByProjectId: new Map([['delivery', 'team-1']]),
    visibleSidebarProjects: [project('delivery')],
  }, calls)
  const menu = row(model, 'projects', 'project:delivery').menu
  assert.ok(menu)

  assert.equal(menu.label, 'Project actions for Project delivery')
  // A project's name, picture and people are its Settings' — nothing
  // destructive sits beside opening them.
  assert.deepEqual(
    menu.items.map((item) => [item.id, item.icon, item.label]),
    [
      ['add-channel', 'plus', 'Add channel to project'],
      ['settings', 'settings', 'Project settings'],
    ],
  )
  for (const item of menu.items) item.onPress()
  assert.deepEqual(calls, [
    ['createChannel', { projectId: 'delivery', projectName: 'Project delivery', teamId: 'team-1' }],
    ['projectSettings', 'delivery'],
  ])
})

test('a project opens and closes by its chevron, remembered by project', () => {
  const held = row(
    build({ visibleSidebarProjects: [project('delivery', [channel('design')])] }),
    'projects',
    'project:delivery',
  )

  assert.deepEqual(held.expansion, {
    id: 'project:delivery',
    labels: {
      collapse: 'Collapse channels in Project delivery',
      expand: 'Expand channels in Project delivery',
    },
    mode: 'toggle',
    startsExpanded: true,
  })
  assert.equal(held.childrenDomId, 'sidebar-project-delivery-channels')
})

test('project rows stand for what they hold, in Projects and in Starred', () => {
  const delivery = project('delivery', [channel('design')])
  const model = build({
    visibleSidebarProjects: [delivery],
    visibleStarredEntries: [
      { channels: delivery.channels, project: project('website'), starred: true, type: 'project' },
    ],
  })

  assert.equal(row(model, 'projects', 'project:delivery').emphasis, 'strong')
  assert.equal(row(model, 'starred', 'starred:project:website').emphasis, 'strong')
})

test('a closed project says what is waiting inside it; an open one leaves that to its channels', () => {
  const delivery = project('delivery', [
    channel('design', { unreadCount: 2 }),
    channel('build', { unreadCount: 1 }),
  ])
  const input = {
    attentionCountByProjectId: new Map([['delivery', 4]]),
    visibleSidebarProjects: [delivery],
  }

  assert.equal(row(build(input), 'projects', 'project:delivery').unread, undefined)
  assert.equal(
    row(build({ ...input, collapsedProjectIds: new Set(['delivery']) }), 'projects', 'project:delivery')
      .unread,
    7,
  )
})

test('selection follows the project hierarchy', () => {
  const delivery = project('delivery', [channel('design')])
  const onProject = build({ currentProjectId: 'delivery', visibleSidebarProjects: [delivery] })
  const inChannel = build({
    currentChannelId: 'design',
    currentProjectId: 'delivery',
    visibleSidebarProjects: [delivery],
  })
  const elsewhere = build({ currentProjectId: 'website', visibleSidebarProjects: [delivery] })

  assert.equal(row(onProject, 'projects', 'project:delivery').selection, 'current')
  assert.equal(row(inChannel, 'projects', 'project:delivery').selection, 'ancestor')
  assert.equal(row(elsewhere, 'projects', 'project:delivery').selection, undefined)
  const [design] = itemsOf(row(inChannel, 'projects', 'project:delivery').children) as SidebarMenuRow[]
  assert.equal(design?.selection, 'current')
})

test('a starred project’s channels are always shown, and only a starred project can be unstarred', () => {
  const calls: Calls = []
  const website = project('website')
  const model = build({
    visibleStarredEntries: [
      { channels: [channel('launch', { unreadCount: 2 })], project: website, starred: true, type: 'project' },
      // Listed for the starred channel inside it; the project itself is not.
      { channels: [channel('findings')], project: project('research'), starred: false, type: 'project' },
    ],
  }, calls)
  const starred = row(model, 'starred', 'starred:project:website')
  const holder = row(model, 'starred', 'starred:project:research')

  assert.deepEqual(starred.expansion, { mode: 'open' })
  assert.equal(starred.unread, 2)
  assert.equal(starred.star?.starred, true)
  assert.equal(holder.star, undefined)
  const [launch] = itemsOf(starred.children) as SidebarMenuRow[]
  assert.equal(launch?.star?.starred, false)
  assert.equal(launch?.star?.label, 'Add launch to Starred')
  launch?.star?.onToggle()
  starred.star?.onToggle()
  assert.deepEqual(calls, [['star', 'channel', 'launch'], ['star', 'project', 'website']])
})

test('a channel’s name shortens itself wherever it is listed', () => {
  const model = build({
    sidebarGroupDms: [{ dmChannelId: 'group', label: 'Ada, Grace, Linus' }],
    standaloneChannels: [channel('general')],
    visibleSidebarProjects: [project('delivery', [channel('design')])],
    visibleStarredEntries: [{ channel: channel('starred'), type: 'channel' }],
  })
  const [design] = itemsOf(row(model, 'projects', 'project:delivery').children) as SidebarMenuRow[]
  assert.ok(design)

  for (const [held, label] of [
    [row(model, 'channels', 'channel:general'), 'general'],
    [design, 'design'],
    [row(model, 'starred', 'starred:channel:starred'), 'starred'],
    [row(model, 'dms', 'group:group'), 'Ada, Grace, Linus'],
  ] as const) {
    const drawn = element(held.labelNode)
    assert.equal(drawn.type, GroupDmSidebarLabel, label)
    assert.equal(drawn.props.label, label)
    // The row is still called by its whole name.
    assert.equal(held.label, label)
  }
})

test('a locked channel is marked by a lock that says so; an open one by the channel mark', () => {
  const model = build({
    standaloneChannels: [channel('general'), channel('exec', { visibility: 'protected' })],
  })

  assert.deepEqual(row(model, 'channels', 'channel:general').leading, { icon: 'channel' })
  const lock = element(row(model, 'channels', 'channel:exec').leading)
  assert.equal(lock.props.name, 'lock')
  assert.equal(typeof lock.props.title, 'string')
})

test('a channel is starred from its row, wherever it stands', () => {
  const calls: Calls = []
  const model = build({
    standaloneChannels: [channel('general'), channel('announcements')],
    starredChannelIds: new Set(['announcements']),
  }, calls)
  const off = row(model, 'channels', 'channel:general').star
  const on = row(model, 'channels', 'channel:announcements').star

  assert.deepEqual([off?.starred, off?.label], [false, 'Add general to Starred'])
  assert.deepEqual([on?.starred, on?.label], [true, 'Remove announcements from Starred'])
  off?.onToggle()
  assert.deepEqual(calls, [['star', 'channel', 'general']])
})

const people: ChannelsMenuInput['sidebarPeople'] = [
  { dmChannelId: 'dm-jakub', id: 'jakub', label: 'Jakub' },
  { dmChannelId: 'dm-me', id: 'me', isViewer: true, label: 'Ondrej' },
  { id: 'new', label: 'Somebody new' },
]

const directMessages: Partial<ChannelsMenuInput> = {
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

test('the viewer’s own DM sits directly below the Personal Assistant', () => {
  assert.deepEqual(rows(build(directMessages), 'dms').map((held) => held.id), [
    'assistant',
    'user:me',
    'assistant:deep-signal',
    'agent:cto',
    'agent:external',
    'group:dm-group',
    'user:jakub',
    'user:new',
  ])
})

test('the viewer’s row says it is theirs', () => {
  const model = build(directMessages)

  assert.equal(row(model, 'dms', 'user:me').hint, 'you')
  assert.equal(row(model, 'dms', 'user:jakub').hint, undefined)
})

test('what is starred leaves Direct messages, so nothing is listed twice', () => {
  const left = (overrides: Partial<ChannelsMenuInput>): string[] => {
    const shown = new Set(rows(build({ ...directMessages, ...overrides }), 'dms').map((held) => held.id))
    return rows(build(directMessages), 'dms').map((held) => held.id).filter((id) => !shown.has(id))
  }

  assert.deepEqual(left({ starredAgentIds: new Set(['pa']) }), ['assistant'])
  assert.deepEqual(left({ starredChannelIds: new Set(['dm-pa']) }), ['assistant'])
  assert.deepEqual(left({ starredAgentIds: new Set(['cto']) }), ['agent:cto'])
  assert.deepEqual(left({ starredChannelIds: new Set(['dm-cto']) }), ['agent:cto'])
  assert.deepEqual(left({ starredChannelIds: new Set(['dm-signal']) }), ['assistant:deep-signal'])
  assert.deepEqual(left({ starredChannelIds: new Set(['dm-group']) }), ['group:dm-group'])
  assert.deepEqual(left({ starredUserIds: new Set(['jakub']) }), ['user:jakub'])
  assert.deepEqual(left({ starredChannelIds: new Set(['dm-jakub']) }), ['user:jakub'])
  // A starred viewer is skipped like any starred person.
  assert.deepEqual(left({ starredUserIds: new Set(['me']) }), ['user:me'])
})

test('the Personal Assistant is called by the interface’s name for it and starred like anyone else', () => {
  const calls: Calls = []
  const held = row(build({ ...directMessages, personalAssistantUnreadCount: 2 }, calls), 'dms', 'assistant')

  assert.equal(held.label, 'Personal Assistant')
  assert.equal(held.unread, 2)
  assert.equal(held.star?.starred, false)
  held.star?.onToggle()
  held.onSelect?.({} as never)
  assert.deepEqual(calls, [['star', 'agent', 'pa'], ['personalAssistant']])
})

test('before its record has loaded the Personal Assistant is a row with nothing to open or star', () => {
  const held = row(
    build({ personalAssistantBootstrapping: true, personalAssistantUnreadCount: 2 }),
    'dms',
    'assistant',
  )

  assert.equal(held.label, 'Personal Assistant')
  assert.equal(held.star, undefined)
  assert.equal(held.children, undefined)
  assert.equal(held.expansion, undefined)
  // Being set up is said where the count would stand.
  assert.equal(held.unread, undefined)
  assert.ok(isValidElement(held.trailing))
})

test('an agent’s conversations hang under its row, remembered by agent', () => {
  const model = build({ ...directMessages, currentChannelId: 'dm-cto' })
  const cto = row(model, 'dms', 'agent:cto')

  assert.deepEqual(cto.expansion, {
    id: 'agent:cto',
    labels: {
      collapse: 'Collapse conversations with CTO',
      expand: 'Expand conversations with CTO',
    },
    mode: 'toggle',
    // Arriving in the DM opens them.
    startsExpanded: true,
  })
  assert.equal(cto.childrenDomId, 'sidebar-agent-sessions-cto')
  assert.ok(cto.children && isSidebarBranch(cto.children), 'they load when the row is opened')
  const { openFromMenu: openCtoFromMenu, ...ctoParams } = cto.children.params
  assert.equal(typeof openCtoFromMenu, 'function')
  assert.deepEqual(ctoParams, {
    agentId: 'cto',
    agentName: 'CTO',
    channelId: 'dm-cto',
    selected: true,
  })

  const signal = row(model, 'dms', 'assistant:deep-signal')
  assert.equal(signal.expansion?.mode, 'toggle')
  assert.equal(signal.expansion?.mode === 'toggle' && signal.expansion.startsExpanded, false)
  // The one case with no agent behind the room: nothing to list.
  const external = row(model, 'dms', 'agent:external')
  assert.equal(external.children, undefined)
  assert.equal(external.expansion, undefined)
})

test('in Classic an agent’s row is plain, because the DM lists its conversations itself', () => {
  const model = build({ ...directMessages, currentChannelId: 'dm-cto', navigationStyle: 'classic' })
  const cto = row(model, 'dms', 'agent:cto')

  assert.equal(cto.children, undefined)
  assert.equal(cto.expansion, undefined)
  assert.equal(cto.childrenDomId, undefined)
  // It is still the row that opens the DM, and it is still the current one.
  assert.equal(cto.selection, 'current')
  // The Personal Assistant's DM lists its conversations itself, too.
  const personal = row(model, 'dms', 'assistant')
  assert.equal(personal.children, undefined)
  assert.equal(personal.expansion, undefined)
})

test('in Classic a product assistant keeps its tree, because its DM page has no list of its own', () => {
  // A product assistant is one a room cannot place, so its DM page resolves no
  // agent and draws neither the column nor the home: the tree under its row is
  // the only way to its conversations, and to a new one, in either style.
  for (const navigationStyle of ['classic', 'tree'] as const) {
    const signal = row(build({ ...directMessages, navigationStyle }), 'dms', 'assistant:deep-signal')
    assert.ok(signal.children && isSidebarBranch(signal.children), `it has its conversations (${navigationStyle})`)
    assert.equal(signal.expansion?.mode, 'toggle', navigationStyle)
    assert.equal(signal.childrenDomId, 'sidebar-agent-sessions-signal', navigationStyle)
  }
})

test('a room holding conversations is the current row until one of them is', () => {
  const at = (overrides: Partial<ChannelsMenuInput>) => build({ ...directMessages, ...overrides })

  assert.equal(row(at({ currentChannelId: 'dm-cto' }), 'dms', 'agent:cto').selection, 'current')
  assert.equal(
    row(at({ currentChannelId: 'dm-cto', selectedThreadId: 'thread' }), 'dms', 'agent:cto').selection,
    'ancestor',
  )
  assert.equal(
    row(at({ currentChannelId: 'dm-pa', selectedThreadId: 'thread' }), 'dms', 'assistant').selection,
    'ancestor',
  )
  assert.equal(row(at({ currentChannelId: 'dm-pa' }), 'dms', 'assistant').selection, 'current')
  assert.equal(row(at({ currentChannelId: 'dm-cto' }), 'dms', 'assistant').selection, undefined)
  // A group DM holds no conversations: it is the room or it is not.
  assert.equal(
    row(at({ currentChannelId: 'dm-group', selectedThreadId: 'thread' }), 'dms', 'group:dm-group').selection,
    'current',
  )
  // With no room on screen and the assistant's not yet known, nothing is current.
  assert.equal(row(build(), 'dms', 'assistant').selection, undefined)
})

test('a person’s row is current by their DM', () => {
  const model = build({ ...directMessages, activeDmChannelId: 'dm-jakub' })

  assert.equal(row(model, 'dms', 'user:jakub').selection, 'current')
  assert.equal(row(model, 'dms', 'user:me').selection, undefined)
  assert.equal(row(model, 'dms', 'user:new').selection, undefined)
})

test('the starred Personal Assistant follows its direct-message route', () => {
  const calls: Calls = []
  const model = build({
    ...directMessages,
    currentChannelId: 'dm-pa',
    selectedThreadId: 'thread',
    starredAgentIds: new Set(['pa']),
    visibleStarredEntries: [{ agent: assistant, type: 'agent' }],
  }, calls)
  const held = row(model, 'starred', 'starred:agent:pa')

  assert.equal(held.label, 'Personal Assistant')
  assert.equal(held.selection, 'ancestor')
  assert.equal(held.prewarm, '/channels/dm-pa')
  assert.equal(held.expansion?.mode === 'toggle' && held.expansion.id, 'agent:pa')
  assert.equal(held.star?.starred, true)
  held.onSelect?.({} as never)
  held.star?.onToggle()
  assert.deepEqual(calls, [['channel', 'dm-pa'], ['star', 'agent', 'pa']])
})

test('a starred agent with no DM yet leads to its own page', () => {
  const calls: Calls = []
  const model = build({ visibleStarredEntries: [{ agent: agent('solo'), type: 'agent' }] }, calls)
  const held = row(model, 'starred', 'starred:agent:solo')

  assert.equal(held.prewarm, '/admin/agents/solo')
  assert.equal(held.children, undefined)
  held.onSelect?.({} as never)
  assert.deepEqual(calls, [['agent', 'solo']])
})

test('a starred agent is found by its home channel, or by the DM the menu lists', () => {
  const model = build({
    ...directMessages,
    visibleStarredEntries: [
      { agent: agent('designer', { homeChannelId: 'home-designer' as never }), type: 'agent' },
      { agent: agent('cto'), type: 'agent' },
    ],
  })

  assert.equal(row(model, 'starred', 'starred:agent:designer').prewarm, '/channels/home-designer')
  assert.equal(row(model, 'starred', 'starred:agent:cto').prewarm, '/channels/dm-cto')
})

test('a starred agent DM is the row Direct messages draws for it, with its picture and conversations', () => {
  const calls: Calls = []
  const starredCto: Partial<ChannelsMenuInput> = {
    ...directMessages,
    currentChannelId: 'dm-cto',
    selectedThreadId: 'thread',
    starredChannelIds: new Set(['dm-cto']),
    unreadCountByChannelId: new Map([['dm-cto', 1]]),
    visibleStarredEntries: [
      { channel: channel('dm-cto', { label: 'CTO', type: 'dm' }), type: 'channel' },
      { channel: channel('general'), type: 'channel' },
    ],
  }
  const model = build(starredCto, calls)
  const listed = row(
    build({ ...starredCto, starredChannelIds: new Set(), visibleStarredEntries: [] }),
    'dms',
    'agent:cto',
  )
  const dm = row(model, 'starred', 'starred:channel:dm-cto')
  const room = row(model, 'starred', 'starred:channel:general')

  // The agent's picture, never a channel's mark.
  const picture = element(dm.leading)
  assert.deepEqual(picture.props, element(listed.leading).props)
  assert.equal(picture.props.agentId, 'cto')
  assert.equal(dm.label, 'CTO')
  // Its conversations hang under it, open or closed as wherever else it is listed.
  assert.deepEqual(dm.expansion, listed.expansion)
  assert.ok(dm.children && isSidebarBranch(dm.children), 'its conversations load under it')
  const { openFromMenu: openStarredFromMenu, ...starredParams } = dm.children.params
  assert.equal(typeof openStarredFromMenu, 'function')
  assert.deepEqual(starredParams, {
    agentId: 'cto',
    agentName: 'CTO',
    channelId: 'dm-cto',
    selected: true,
  })
  assert.equal(dm.selection, 'ancestor')
  assert.equal(dm.unread, 1)
  // Its star is the room's, which is what was starred.
  assert.equal(dm.star?.starred, true)
  dm.star?.onToggle()
  dm.onSelect?.({} as never)
  assert.deepEqual(calls, [['star', 'channel', 'dm-cto'], ['channel', 'dm-cto']])
  // A room is a room: its mark, and nothing under it.
  assert.deepEqual(room.leading, { icon: 'channel' })
  assert.equal(room.children, undefined)
  assert.equal(room.expansion, undefined)
})

test('every starred DM keeps the face Direct messages gives it', () => {
  const dm = (id: string, extra: Partial<ChannelRecord> = {}) =>
    ({ channel: channel(id, { type: 'dm', ...extra }), type: 'channel' as const })
  const model = build({
    ...directMessages,
    visibleStarredEntries: [
      dm('dm-pa', { label: 'Nessie' }),
      dm('dm-signal', { label: 'DeepSignal' }),
      dm('dm-group', { isGroupDm: true, label: 'Ada, Grace' }),
      dm('dm-jakub', { dmUserId: 'jakub' as never, label: 'Jakub' }),
      dm('dm-quiet', { dmUserId: 'grace' as never, label: 'Grace' }),
    ],
  })
  const listed = build(directMessages)
  const face = (held: SidebarMenuRow) => {
    const drawn = element(held.leading)
    return [drawn.type, drawn.props.label ?? drawn.props.displayName, drawn.props.userId]
  }

  for (const [starredId, listedId] of [
    ['starred:channel:dm-pa', 'assistant'],
    ['starred:channel:dm-signal', 'assistant:deep-signal'],
    ['starred:channel:dm-group', 'group:dm-group'],
    ['starred:channel:dm-jakub', 'user:jakub'],
  ] as const) {
    const held = row(model, 'starred', starredId)
    const same = row(listed, 'dms', listedId)
    assert.deepEqual(face(held), face(same), starredId)
    assert.equal(held.label, same.label, starredId)
  }
  // Somebody whose DM has gone quiet is still drawn as themselves.
  const quiet = element(row(model, 'starred', 'starred:channel:dm-quiet').leading)
  assert.deepEqual([quiet.props.userId, quiet.props.displayName], ['grace', 'Grace'])
})

test('a person’s picture carries their presence only under a finger', () => {
  const desk = element(row(build(directMessages), 'dms', 'user:jakub').leading)
  const touch = element(row(build({ ...directMessages, picture: 22, touch: true }), 'dms', 'user:jakub').leading)

  assert.equal(desk.props.size, 20)
  assert.equal(desk.props.showPresence, false)
  assert.equal(desk.props.presenceRingWidth, undefined)
  assert.equal(touch.props.size, 22)
  assert.equal(touch.props.showPresence, true)
  // Cut out of the list in the list's own colour.
  assert.equal(touch.props.presenceRingWidth, 3)
  assert.equal(touch.props.ringColor, 'var(--sb)')
  // A status is said after the name, never on the picture.
  for (const drawn of [desk, touch]) assert.equal(drawn.props.showStatus, false)
})

test('a person’s status follows their name', () => {
  const model = build({
    ...directMessages,
    getPresence: (userId) =>
      (userId === 'jakub' ? { statusEmoji: '🌴', statusLabel: 'On holiday' } : null),
  })

  assert.deepEqual(element(row(model, 'dms', 'user:jakub').labelSuffix).props, {
    statusEmoji: '🌴',
    statusLabel: 'On holiday',
  })
  assert.equal(element(row(model, 'dms', 'user:me').labelSuffix).props.statusEmoji, undefined)
})

test('a row warms where it leads before the press', () => {
  const model = build({
    ...directMessages,
    standaloneChannels: [channel('general')],
    visibleSidebarProjects: [project('delivery', [channel('design')])],
  })
  const [design] = itemsOf(row(model, 'projects', 'project:delivery').children) as SidebarMenuRow[]

  assert.equal(row(model, 'channels', 'channel:general').prewarm, '/channels/general')
  assert.equal(row(model, 'projects', 'project:delivery').prewarm, '/projects/delivery')
  assert.equal(design?.prewarm, '/channels/design')
  assert.equal(row(model, 'dms', 'assistant').prewarm, '/channels/dm-pa')
  assert.equal(row(model, 'dms', 'agent:cto').prewarm, '/channels/dm-cto')
  assert.equal(row(model, 'dms', 'group:dm-group').prewarm, '/channels/dm-group')
  assert.equal(row(model, 'dms', 'user:jakub').prewarm, '/channels/dm-jakub')
  // A person with no DM channel yet has nothing to warm: opening the
  // conversation creates it.
  assert.equal(row(model, 'dms', 'user:new').prewarm, undefined)
})

test('unread counts come from the room each row opens', () => {
  const model = build({
    ...directMessages,
    unreadCountByChannelId: new Map([['dm-jakub', 2], ['dm-cto', 5], ['dm-group', 1]]),
  })

  assert.equal(row(model, 'dms', 'user:jakub').unread, 2)
  assert.equal(row(model, 'dms', 'agent:cto').unread, 5)
  assert.equal(row(model, 'dms', 'group:dm-group').unread, 1)
  assert.equal(row(model, 'dms', 'user:new').unread, 0)
})

test('collapsed categories count their own rows, including rooms hidden under projects and agents', () => {
  const starredRoom = channel('dm-cto', { type: 'dm', unreadCount: 5 })
  const input: Partial<ChannelsMenuInput> = {
    ...directMessages,
    attentionCountByProjectId: new Map([['delivery', 2]]),
    personalAssistantUnreadCount: 1,
    standaloneChannels: [channel('general', { unreadCount: 4 })],
    starredAgentIds: new Set(['cto']),
    starredChannelIds: new Set(['dm-cto']),
    unreadCountByChannelId: new Map([['dm-cto', 5], ['dm-designer', 2], ['dm-group', 3]]),
    visibleSidebarProjects: [project('delivery', [channel('design', { unreadCount: 3 })])],
    visibleStarredEntries: [
      { agent: agent('cto'), type: 'agent' },
      { channel: starredRoom, type: 'channel' },
      { agent: agent('designer', { homeChannelId: 'dm-designer' as never }), type: 'agent' },
      { channels: [channel('findings', { unreadCount: 2 })], project: project('research'), starred: true, type: 'project' },
    ],
  }
  for (const collapsedProjectIds of [new Set<string>(), new Set(['delivery'])]) {
    const model = build({ ...input, collapsedProjectIds })
    assert.deepEqual(model.groups.map((held) => held.header?.unreadWhenCollapsed?.text),
      [undefined, '9', '5', '4', '4', undefined])
    assert.equal(group(model, 'projects').header?.unreadWhenCollapsed?.label, 'Unread (5)')
  }
  assert.ok(build().groups.every((held) => held.header?.unreadWhenCollapsed === undefined))
})

test('row ids are the menu’s own, so no two rows share one', () => {
  const delivery = project('delivery', [channel('design')])
  const model = build({
    ...directMessages,
    standaloneChannels: [channel('general')],
    visibleSidebarProjects: [delivery],
    visibleStarredEntries: [
      { agent: agent('designer'), type: 'agent' },
      { channel: channel('announcements'), type: 'channel' },
      { channels: [channel('launch')], project: project('website'), starred: true, type: 'project' },
      { person: { id: 'grace', label: 'Grace' }, type: 'user' },
    ],
  })
  const ids: string[] = []
  const collect = (items: SidebarMenuItem[]) => {
    for (const item of items) {
      ids.push(item.id)
      if (item.kind === 'row' && item.children && !isSidebarBranch(item.children)) {
        collect(itemsOf(item.children))
      }
    }
  }
  for (const held of model.groups) collect(itemsOf(held.items).filter((item) => item.kind === 'row'))

  assert.equal(new Set(ids).size, ids.length, ids.join(', '))
})

test('the agent whose DM is on screen is found wherever the menu lists it', () => {
  const shown = {
    personalAssistantAgent: assistant,
    personalAssistantChannelId: 'dm-pa',
    sidebarAgentDms: directMessages.sidebarAgentDms ?? [],
    sidebarProductAssistants: directMessages.sidebarProductAssistants ?? [],
    visibleStarredEntries: [
      { agent: agent('designer', { homeChannelId: 'home-designer' as never }), type: 'agent' as const },
    ],
  }

  assert.equal(agentOfRoom({ ...shown, currentChannelId: 'dm-pa' }), 'pa')
  assert.equal(agentOfRoom({ ...shown, currentChannelId: 'dm-signal' }), 'signal')
  assert.equal(agentOfRoom({ ...shown, currentChannelId: 'dm-cto' }), 'cto')
  assert.equal(agentOfRoom({ ...shown, currentChannelId: 'home-designer' }), 'designer')
  assert.equal(agentOfRoom({ ...shown, currentChannelId: 'dm-external' }), undefined)
  assert.equal(agentOfRoom({ ...shown, currentChannelId: 'general' }), undefined)
  assert.equal(agentOfRoom({ ...shown, currentChannelId: undefined }), undefined)
})
