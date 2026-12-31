import assert from 'node:assert/strict'
import test from 'node:test'
import { ANDROID_PHONE, IPAD, IPHONE, id, room } from './core-fixtures'
import type { CoreLayout } from './navigation/address'
import {
  emptyNavigation, MAX_ENTRIES, parseSnapshot, placeOf, reduceNavigation, snapshotOf, stackOf, tabOwning, topOf,
  type NavAction, type NavState, type TabRoot,
} from './navigation/reducer'

const TABS: readonly TabRoot[] = [
  { key: 'channels', path: '/channels' }, { key: 'comms', path: '/comms' }, { key: 'projects', path: '/projects' },
  { key: 'admin', path: '/admin' }, { key: 'dev', path: '/dev' },
]
const SHORTCUT: TabRoot = { key: 'project:p1', path: '/projects/p1' }

const start = (layout: CoreLayout = IPHONE, tabs = TABS): NavState =>
  reduceNavigation(emptyNavigation(layout), { type: 'reset', generation: 'g1', tabs })
const after = (state: NavState, ...actions: NavAction[]): NavState =>
  actions.reduce((current, action) => reduceNavigation(current, action), state)
const addresses = (state: NavState, tab?: string): string[] => stackOf(state, tab).map(entry => entry.address)

const push = (address: string): NavAction => ({ type: 'open', address, intent: 'push' })
const link = (address: string): NavAction => ({ type: 'link', address })
const select = (tab: string): NavAction => ({ type: 'select', tab })
const BACK: NavAction = { type: 'back' }

test('a session starts in Channels with every tab at its root', () => {
  const state = start()
  assert.equal(state.selected, 'channels')
  assert.deepEqual(TABS.map(tab => addresses(state, tab.key)), TABS.map(tab => [tab.path]))
})

test('Back closes screens, then returns to Channels, then is not used', () => {
  const open = after(start(), select('comms'), push('/comms/inbox?view=all'))
  assert.deepEqual(addresses(open), ['/comms', '/comms/inbox?view=all'])
  const root = after(open, BACK)
  assert.deepEqual(addresses(root), ['/comms'])
  const home = after(root, BACK)
  assert.equal(home.selected, 'channels')
  assert.equal(after(home, BACK), home)
})

test('a tab keeps its screens, and touching it again returns to its root', () => {
  const open = after(start(), select('comms'), push('/comms/inbox?view=all'), select('channels'), push(room(1)))
  const back = after(open, select('comms'))
  assert.deepEqual(addresses(back), ['/comms', '/comms/inbox?view=all'])
  assert.deepEqual(addresses(back, 'channels'), ['/channels', room(1)])
  assert.deepEqual(addresses(after(back, select('comms'))), ['/comms'])
})

test('a filter changes the screen in place, so its visit and its Back stay', () => {
  const open = after(start(), select('comms'), push('/comms/inbox?view=all'))
  const filtered = after(open, push('/comms/inbox?view=mine'))
  assert.deepEqual(addresses(filtered), ['/comms', '/comms/inbox?view=mine'])
  assert.equal(topOf(filtered)?.key, topOf(open)?.key)
})

test('going to the screen beneath is going back to it', () => {
  const open = after(start(), select('comms'), push('/comms/contact-forms'), push('/comms/contact-forms/f1'))
  const beneath = stackOf(open).at(-2)?.key
  const back = after(open, push('/comms/contact-forms'))
  assert.equal(topOf(back)?.key, beneath)
  assert.equal(stackOf(back).length, 2)
})

test('the root of a section, asked for by name, is its tab and not a copy', () => {
  const state = after(start(), push(room(1)), push('/projects'))
  assert.equal(state.selected, 'projects')
  assert.deepEqual(addresses(state), ['/projects'])
  assert.deepEqual(addresses(state, 'channels'), ['/channels', room(1)])
})

test('Back goes from a coding session to Sessions and from there to Dev', () => {
  const listed = after(start(), select('dev'), push('/dev/sessions'), push('/dev/t3/m1/s1'))
  assert.deepEqual(addresses(listed), ['/dev', '/dev/sessions', '/dev/t3/m1/s1'])
  assert.deepEqual(addresses(after(listed, BACK)), ['/dev', '/dev/sessions'])
  assert.deepEqual(addresses(after(listed, BACK, BACK)), ['/dev'])
  // An alert or a link passes through the same screens, on an iPad too.
  for (const layout of [IPHONE, IPAD, ANDROID_PHONE]) {
    const linked = after(start(layout), link('/dev/t3/m1/s1'))
    assert.deepEqual(addresses(linked).slice(-2), ['/dev/sessions', '/dev/t3/m1/s1'])
    assert.equal(stackOf(linked).at(-2)?.presenter, 'menu')
  }
})

test('a document opens over what named it, so Back returns there', () => {
  const tabs = [...TABS, { key: 'knowledge', path: '/knowledge-base' }]
  const first = '/knowledge-base/pages/p1'
  const open = after(start(IPHONE, tabs), select('knowledge'), push('/knowledge-base/spaces/s1'), push(first))
  const linked = after(open, push('/knowledge-base?spaceId=s1&pageId=p2'))
  const beneath = ['/knowledge-base', '/knowledge-base/spaces/s1', first]
  assert.deepEqual(addresses(linked), [...beneath, '/knowledge-base/pages/p2'])
  assert.deepEqual(addresses(after(linked, BACK)), beneath)
  for (const layout of [IPHONE, IPAD]) {
    const cold = after(start(layout, tabs), link(first))
    assert.equal(cold.selected, 'knowledge')
    assert.deepEqual(addresses(cold), ['/knowledge-base', first])
  }
})

test('a link puts the parents beneath a nested address', () => {
  const thread = `${room(1)}/threads/${room(2).slice('/channels/'.length)}`
  const state = after(start(), select('comms'), link(thread))
  assert.equal(state.selected, 'channels')
  assert.deepEqual(addresses(state), ['/channels', room(1), thread])
  assert.deepEqual(addresses(after(state, BACK)), ['/channels', room(1)])
})

test('a link keeps the screens that are already on its way', () => {
  const thread = `${room(1)}/threads/${room(2).slice('/channels/'.length)}`
  const open = after(start(), push(room(1)))
  const state = after(open, link(thread))
  assert.deepEqual(stackOf(state).slice(0, 2).map(({ key }) => key), stackOf(open).map(({ key }) => key))
})

test('a link into a project with a tab of its own opens there', () => {
  const tabs = [...TABS, SHORTCUT]
  const state = after(start(IPHONE, tabs), link('/projects/p1/backlog'))
  assert.equal(state.selected, 'project:p1')
  assert.deepEqual(addresses(state), ['/projects/p1', '/projects/p1/backlog'])
  assert.deepEqual(addresses(after(start(), link('/projects/p1/backlog'))), ['/projects', '/projects/p1/backlog'])
})

test('an address belongs to the tab that lists it', () => {
  assert.equal(tabOwning(TABS, '/alerts'), 'channels')
  assert.equal(tabOwning(TABS, '/comms/saved-replies'), 'admin')
  assert.equal(tabOwning(TABS, '/projects/p1/board'), 'projects')
  assert.equal(tabOwning([...TABS, SHORTCUT], '/projects/p1/board'), 'project:p1')
  assert.equal(tabOwning(TABS, '/finance'), null)
})

test('a sheet stands over the screens and never among them', () => {
  const open = after(start(), push(room(1)), push('/compose/project'))
  assert.equal(open.sheet?.address, '/compose/project')
  assert.deepEqual(addresses(open), ['/channels', room(1)])
  assert.equal(after(open, BACK).sheet, null)
  assert.deepEqual(addresses(after(open, BACK)), ['/channels', room(1)])
  const next = after(open, push(room(2)))
  assert.equal(next.sheet, null)
  assert.equal(topOf(next)?.address, room(2))
  assert.equal(after(open, { type: 'close-sheet', key: 'visit-0' }), open)
})

test('a sent message takes the place of the empty one on both platforms', () => {
  for (const layout of [IPHONE, ANDROID_PHONE]) {
    const state = after(start(layout), push('/channels/new'), push(room(1)))
    assert.deepEqual(addresses(state), ['/channels', room(1)])
    assert.equal(state.sheet, null)
  }
})

test('an address no screen draws says so in its place and is not kept', () => {
  const state = after(start(), push('/no-such-page'))
  assert.equal(topOf(state)?.missing, true)
  assert.deepEqual(addresses(after(state, BACK)), ['/channels'])
  assert.deepEqual(snapshotOf(state).stacks.channels, ['/channels'])
})

test('a screen that cannot draw itself keeps its place, and a sheet takes one', () => {
  const page = after(start(), push(room(1)))
  const key = topOf(page)?.key ?? ''
  const said = after(page, { type: 'missing', key })
  assert.deepEqual([topOf(said)?.key, topOf(said)?.missing], [key, true])
  const sheet = after(page, push('/compose/project'))
  const moved = after(sheet, { type: 'missing', key: sheet.sheet?.key ?? '' })
  assert.equal(moved.sheet, null)
  assert.deepEqual([topOf(moved)?.address, topOf(moved)?.missing], ['/compose/project', true])
})

test('the system says which screen its own Back uncovered', () => {
  const open = after(start(), push(room(1)), push(`${room(1)}/info`))
  const root = stackOf(open)[0]?.key ?? ''
  assert.deepEqual(addresses(after(open, { type: 'popped', key: root })), ['/channels'])
  assert.equal(after(open, { type: 'popped', key: 'visit-0' }), open)
})

test('a long visit drops its oldest screens and keeps the root', () => {
  const rooms = Array.from({ length: MAX_ENTRIES + 5 }, (_, index) => push(room(index + 1)))
  const state = after(start(), ...rooms)
  assert.equal(stackOf(state).length, MAX_ENTRIES)
  assert.equal(addresses(state)[0], '/channels')
  assert.equal(addresses(state).at(-1), room(MAX_ENTRIES + 5))
})

test('a cold start reopens what was saved, without what this build cannot draw', () => {
  const left = after(start(), push(room(1)), select('comms'), push('/comms/inbox?view=all'))
  const snapshot = parseSnapshot(JSON.parse(JSON.stringify(snapshotOf(left))))
  assert.ok(snapshot)
  const back = reduceNavigation(emptyNavigation(IPHONE), { type: 'reset', generation: 'g2', tabs: TABS, snapshot: {
    ...snapshot, stacks: { ...snapshot.stacks, comms: [...snapshot.stacks.comms ?? [], '/no-such-page'] },
  } })
  assert.equal(back.selected, 'comms')
  assert.deepEqual(addresses(back), ['/comms', '/comms/inbox?view=all'])
  assert.deepEqual(addresses(back, 'channels'), ['/channels', room(1)])
})

test('something that is not a saved history is not read as one', () => {
  for (const value of [null, 'x', {}, { version: 2, selected: 'channels', stacks: {} },
    { version: 1, selected: 'channels', stacks: { channels: [7] } }, { version: 1, selected: 'channels', stacks: null },
    { version: 1, selected: 'channels', stacks: { channels: Array.from({ length: MAX_ENTRIES + 1 }, () => '/a') } }]) {
    assert.equal(parseSnapshot(value), null)
  }
})

test('a section the team switched off closes, and the person stands in Channels', () => {
  const open = after(start(), push(room(1)), select('projects'))
  const state = after(open, { type: 'tabs', tabs: TABS.filter(tab => tab.key !== 'projects') })
  assert.equal(state.selected, 'channels')
  assert.deepEqual(addresses(state), ['/channels', room(1)])
  assert.equal(state.stacks.projects, undefined)
})

test('beside its list, a screen of the same depth takes the place of the open one', () => {
  const inbox = after(start(IPAD), select('comms'), push('/comms/inbox?view=all'))
  assert.deepEqual(addresses(inbox), ['/comms/inbox?view=all'])
  const form = after(inbox, push('/comms/contact-forms/f1'))
  assert.deepEqual(addresses(form), ['/comms/inbox?view=all', '/comms/contact-forms/f1'])
})

test('beside its list, a detail opened from another goes back to it, and the list keeps marking where it began', () => {
  const [shifts, shift, crew] = ['/calendar?tab=shifts', '/calendar/events/e1', '/calendar/crews/c1']
  const open = after(start(IPAD), select('comms'), push(shifts), push(shift), push(crew))
  assert.deepEqual(addresses(open), [shifts, shift, crew])
  assert.equal(placeOf(open)?.address, shifts)
  assert.deepEqual(addresses(after(open, BACK)), [shifts, shift])
  assert.deepEqual(addresses(after(open, push('/comms/outbox'))), ['/comms/outbox'])
  assert.equal(placeOf(after(start(IPAD), select('comms'), push('/comms/outbox/m1')))?.address, '/comms/outbox/m1')
})

test('a section with no list keeps every screen a person came through, on a wide screen too', () => {
  const tabs = [...TABS, { key: 'knowledge', path: '/knowledge-base' }]
  const space = '/knowledge-base/spaces/s1'
  const item = `${space}/items/i1`
  const docs = after(start(IPAD, tabs), select('knowledge'))
  const open = after(docs, push(space), push(item))
  assert.deepEqual(addresses(open), ['/knowledge-base', space, item])
  assert.deepEqual(addresses(after(open, BACK)), ['/knowledge-base', space])
  assert.deepEqual(addresses(after(docs, link(space))), ['/knowledge-base', space])
  assert.deepEqual(addresses(after(open, select('knowledge'))), ['/knowledge-base'])
  // Your settings have a list wherever they are open, so one of their pages takes the place of another.
  const settings = after(docs, push('/settings/profile'), push('/settings/notifications'))
  assert.deepEqual(addresses(settings), ['/knowledge-base', '/settings/notifications'])
})

test('a change of layout keeps the open screen, and a first page nobody chose steps aside', () => {
  const phone = after(start(), select('comms'), push('/comms/inbox?view=all'))
  const wide = after(phone, { type: 'layout', layout: IPAD })
  assert.deepEqual(addresses(wide), ['/comms/inbox?view=all'])
  assert.deepEqual(addresses(after(wide, { type: 'layout', layout: IPHONE })), ['/comms', '/comms/inbox?view=all'])
  const untouched = after(start(IPAD), select('comms'), { type: 'layout', layout: IPHONE })
  assert.deepEqual(addresses(untouched), ['/comms'])
  assert.equal(after(phone, { type: 'layout', layout: { ...IPHONE } }), phone)
})

test('a visit is named once for the life of the process', () => {
  const first = after(start(), push(room(1)))
  const second = after(first, { type: 'reset', generation: 'g2', tabs: TABS })
  const used = new Set(Object.values(first.stacks).flat().map(({ key }) => key))
  assert.ok(Object.values(second.stacks).flat().every(({ key }) => !used.has(key)))
})

test('a screen that steps aside gives its place away, and is never drawn twice', () => {
  const made = after(start(), push(room(1)), push(room(2)))
  const aside = (state: NavState, address: string) => after(state, { type: 'open', address, intent: 'replace' })
  assert.deepEqual(addresses(aside(made, room(3))), ['/channels', room(1), room(3)])
  assert.deepEqual(addresses(aside(made, room(1))), ['/channels', room(1)])
  assert.equal(aside(made, '/projects').selected, 'projects')
})

test('Back from an item returns to its channel list or details on phones and tablets', () => {
  const thread = room(1) + '/threads/' + id(2)
  const hit = thread + '?message=' + id(3)
  for (const layout of [IPHONE, ANDROID_PHONE, IPAD]) {
    for (const [from, to] of [
      [room(1) + '/search', hit], [room(1) + '?tab=files', hit],
      [thread + '?tab=files', hit], ['/channels/inbox/unread?section=direct', hit],
      [thread + '/info', thread + '?tab=files'], [thread + '/info', thread + '/tools/browser'],
      [room(1) + '/info', room(1) + '/tools/conversations'],
      [thread + '?tab=to-dos', thread],
      [thread + '?tab=files&files-view=thread', hit],
      [thread, thread + '?tab=messages'], [thread + '?tab=messages', thread],
      [thread + '?tab=to-dos', room(4) + '/threads/' + id(5) + '?tab=messages'],
      ['/admin/agents/' + id(4) + '/todos/' + id(5) + '?tab=todos', thread],
      ['/admin/agents/' + id(4) + '?tab=sub-agents', '/admin/agents/' + id(5) + '?tab=sub-agents'],
    ] as const) {
      const open = after(start(layout), push(from), push(to))
      assert.equal(topOf(open)?.address, to)
      assert.equal(topOf(after(open, BACK))?.address, from)
    }
    const activity = '/admin/agents/' + id(4) + '?tab=activity'
    const review = after(start(layout), push(thread), push(activity), push(thread))
    assert.equal(topOf(review)?.address, thread)
    assert.equal(topOf(after(review, BACK))?.address, activity)
    assert.equal(topOf(after(review, BACK, BACK))?.address, thread)
  }
})
