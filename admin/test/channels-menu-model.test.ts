import test from 'node:test'
import assert from 'node:assert/strict'
import { type SidebarMenuRow } from '../src/components/shared/sidebar-menu/model'
import { GroupDmSidebarLabel } from '../src/layouts/admin-shell/GroupDmSidebarLabel'
import {
  channel,
  project,
  type Calls,
  build,
  group,
  itemsOf,
  rows,
  row,
  notes,
  element,
  people,
} from './channels-menu-fixture.js'

test('the menu is the Channels list the shells already find', () => {
  const model = build()

  assert.equal(model.id, 'channels')
  assert.equal(model.frame, 'aside')
  // One scroller for every route in the section, so its remembered position
  // needs a constant key (docs/navigation/overview.md §4.13).
  assert.equal(model.scrollKey, 'sidebar:channel-list')
})

test('Threads and Unread messages head the menu, above Starred', () => {
  const model = build({
    threadsUnreadCount: 3,
    visibleStarredEntries: [{ channel: channel('starred'), type: 'channel' }],
  })

  assert.deepEqual(model.groups.map((held) => held.id), ['top', 'starred', 'projects', 'channels', 'dms'])
  assert.equal(group(model, 'top').header, undefined)
  assert.deepEqual(rows(model, 'top').map((held) => held.label), ['Threads', 'Unread messages'])
  assert.equal(row(model, 'top', 'threads').unread, 3)
  // A permanent destination: it is listed with nothing unread too.
  assert.equal(row(model, 'top', 'unread-messages').unread, 0)
})

test('Threads and Unread messages are current on their own pages', () => {
  assert.equal(row(build({ pathname: '/threads' }), 'top', 'threads').selection, 'current')
  assert.equal(row(build({ pathname: '/threads' }), 'top', 'unread-messages').selection, undefined)
  assert.equal(
    row(build({ pathname: '/unread-messages' }), 'top', 'unread-messages').selection,
    'current',
  )
})

test('Starred is left out when nothing is starred', () => {
  assert.deepEqual(build().groups.map((held) => held.id), ['top', 'projects', 'channels', 'dms'])
})

test('the sections keep the ids things outside the menu find them by', () => {
  const model = build({ visibleStarredEntries: [{ channel: channel('starred'), type: 'channel' }] })

  assert.deepEqual(
    model.groups.map((held) => held.domId),
    [undefined, 'sidebar-nav-starred', 'sidebar-nav-projects', 'sidebar-nav-channels', 'sidebar-nav-direct-messages'],
  )
  assert.equal(group(model, 'starred').header?.icon, 'star')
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
  assert.equal(launch?.star?.starred, true)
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
