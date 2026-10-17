import test from 'node:test'
import assert from 'node:assert/strict'
import { isValidElement } from 'react'
import { isSidebarBranch, type SidebarMenuItem, type SidebarMenuRow } from '../src/components/shared/sidebar-menu/model'
import { agentOfRoom, type ChannelsMenuInput } from '../src/layouts/admin-shell/channels-menu/buildChannelsMenuModel'
import type { ChannelRecord } from '../src/lib/api-client'
import {
  channel,
  project,
  agent,
  assistant,
  type Calls,
  build,
  group,
  itemsOf,
  rows,
  row,
  element,
  directMessages,
} from './channels-menu-fixture.js'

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
