import assert from 'node:assert/strict'
import test from 'node:test'
import type { NativeCopy } from '../i18n/native'
import type { NativeStackHistory, NativeStackMessage } from '../lib/native-stack'
import { ANDROID_PHONE, ANDROID_WIDE, IPAD, IPHONE, id, room, sessionOf } from './core-fixtures'
import type { CoreLayout } from './navigation/address'
import { AndroidScreens, type AndroidLayer } from './navigation/android-screens'
import { NavigationController } from './navigation/controller'
import { topOf } from './navigation/reducer'
import { HOME_SCREEN, KEPT_TABS, LIST_SCREEN, type CoreScene } from './navigation/scene'
import { StackPublisher, type StackChrome } from './navigation/stack-publisher'

const open = (layout: CoreLayout, app: 'nessie' | 'family' = 'nessie') => {
  const navigation = new NavigationController({ app, layout, locale: 'en-GB', save: () => undefined })
  navigation.begin(sessionOf())
  const scene = (over: Partial<CoreScene> = {}): CoreScene => {
    const { state, sections } = navigation.getView()
    assert.ok(sections)
    return {
      session: sessionOf(), state, sections, copy: navigation.copy(), locale: 'en-GB', teamName: 'Acme',
      owner: key => `owner-of-${key}`,
      menu: root => ({ root, revision: 1, model: { id: root, label: root, entries: [] } }), ...over,
    }
  }
  return { navigation, scene, key: () => topOf(navigation.getView().state)?.key ?? '' }
}

const CREATION = { message: 'Message', channel: 'Channel', project: 'Project', agent: 'Agent', ticket: 'Ticket',
  website: 'Website' }
const CHROME: StackChrome = {
  copy: { creation: { ...CREATION, openMenu: 'Create' } } as unknown as NativeCopy,
  badges: {}, offers: { agent: true, project: true, ticket: true, website: true },
}

const stack = (layout: CoreLayout) => {
  const app = open(layout)
  let sent: NativeStackMessage[] = []
  const publisher = new StackPublisher(message => { sent.push(message) }, CHROME)
  const take = (): NativeStackMessage[] => {
    const messages = sent
    sent = []
    return messages
  }
  /** What one publish sends, by kind. */
  const present = (over?: Partial<CoreScene>): NativeStackMessage[] => {
    publisher.present(app.scene(over))
    return take()
  }
  const history = (messages: NativeStackMessage[]): NativeStackHistory => {
    const last = messages.at(-1)
    assert.ok(last?.t === 'stack')
    return last
  }
  return { ...app, publisher, take, present, history }
}
const kinds = (messages: NativeStackMessage[]): string[] => messages.map(({ t }) => t)

test('an iPhone gets its Channels list and the history, and a tap changes the history alone', () => {
  const { navigation, publisher, present, history, key } = stack(IPHONE)
  assert.deepEqual(publisher.needs(navigation.getView().state),
    { screens: [{ key: HOME_SCREEN, path: '/channels-home' }], menus: [] })
  const first = present()
  assert.deepEqual(kinds(first), ['home', 'stack'])
  assert.deepEqual(history(first).entries.map(({ kind }) => kind), ['home'])
  navigation.open(room(1))
  const next = present()
  assert.deepEqual(kinds(next), ['stack'])
  assert.deepEqual(history(next).entries.at(-1),
    { kind: 'page', key: key(), address: room(1), owner: `owner-of-${key()}` })
  assert.deepEqual(present(), [])
})

test('a request the stack counted is answered even when it changed nothing', () => {
  const { publisher, present, history } = stack(IPHONE)
  present()
  publisher.answer(3)
  assert.equal(history(present()).answered, 3)
  publisher.answer(2)
  assert.deepEqual(present(), [])
})

test('a section list goes out before the history that names it, and again only for new rows', () => {
  const { navigation, present, history } = stack(IPHONE)
  present()
  navigation.select('comms')
  const first = present()
  assert.deepEqual(kinds(first), ['menu', 'stack'])
  const [entry] = history(first).entries
  assert.deepEqual([entry?.kind, entry?.owner, entry?.bar?.title, entry?.bar?.leading, entry?.bar?.teamLabel],
    ['menu', '/comms', 'Clients', 'team', 'Acme'])
  const changed: CoreScene['menu'] = root => ({ root, revision: 2, model: { id: root, label: root, entries: [] } })
  assert.deepEqual(kinds(present({ menu: changed })), ['menu'])
})

test('an evicted iOS menu is sent again even if its revision has not changed', () => {
  const { navigation, publisher, present } = stack(IPHONE)
  navigation.select('comms')
  assert.ok(kinds(present()).includes('menu'))
  navigation.select('channels')
  publisher.trimMemory(true)
  present()
  publisher.setForeground(true)
  navigation.select('comms')
  assert.ok(kinds(present()).includes('menu'))
  assert.deepEqual(present(), [])
})

test('Your settings opens over the tab a person is in, so its bar has Back', () => {
  const { navigation, present, history } = stack(IPHONE)
  navigation.open('/settings')
  const entries = history(present()).entries
  assert.deepEqual(entries.map(({ kind }) => kind), ['home', 'menu'])
  assert.equal(entries[1]?.bar?.leading, 'back')
})

test('the coding sessions beside the Dev column have no second team, account or bell in their bar', () => {
  const pad = stack(IPAD)
  pad.navigation.open('/dev/sessions')
  assert.equal(pad.history(pad.present()).entries.at(-1)?.bar?.leading, 'beside')
  const wide = android(ANDROID_WIDE)
  wide.navigation.open('/dev/sessions')
  assert.deepEqual(wide.present().screens.at(-1)?.palette, { menuTitle: 'Sessions', menuLeading: 'beside' })
  const phone = android(ANDROID_PHONE)
  phone.navigation.open('/dev/sessions')
  assert.equal(phone.present().screens.at(-1)?.palette.menuLeading, 'back')
})

test('an address nothing draws, and a screen without a session, say so in their own place', () => {
  const { navigation, present, history } = stack(IPHONE)
  navigation.open('/unknown/place')
  const [, unknown] = history(present()).entries
  assert.equal(unknown?.kind, 'missing')
  assert.ok(unknown?.title && unknown.message)
  navigation.back()
  navigation.open(room(1))
  const [, refused] = history(present({ owner: () => null })).entries
  assert.equal(refused?.kind, 'missing')
})

test('an iPad gets its sections, the list of the open one and the detail beside it', () => {
  const { navigation, publisher, present, history } = stack(IPAD)
  const first = present()
  assert.deepEqual(kinds(first), ['home', 'list', 'sections', 'bar', 'stack'])
  assert.deepEqual(history(first).entries.map(({ kind }) => kind), ['floor'])
  navigation.select('comms')
  const clients = present()
  assert.deepEqual(clients.find(({ t }) => t === 'list'), { t: 'list', section: 'comms', generation: 'g1' })
  const menu = clients.find(({ t }) => t === 'menu')
  assert.ok(menu?.t === 'menu' && menu.own)
  assert.deepEqual(history(clients).entries.map(({ kind, address }) => [kind, address]),
    [['page', '/comms/dashboard']])
  navigation.select('projects')
  assert.ok(publisher.needs(navigation.getView().state).screens
    .some(({ key, path }) => key === LIST_SCREEN && path === '/projects'))
  assert.deepEqual(present().find(({ t }) => t === 'list'),
    { t: 'list', section: 'projects', generation: 'g1', owner: `owner-of-${LIST_SCREEN}` })
  navigation.open('/settings/profile')
  assert.deepEqual(present().find(({ t }) => t === 'list'), { t: 'list', section: 'settings', generation: 'g1' })
})

test('a family Android screen knows whether it is its section’s first, over the bar, or was opened from there', () => {
  const { navigation, present } = android(ANDROID_PHONE, 'family')
  navigation.select('family-chat')
  navigation.open(`/family/chat/${id(1)}`)
  const { list, screens } = present()
  assert.equal(list, null)
  assert.deepEqual(screens.map(({ palette }) => palette.familyRoot), ['true', 'false'])
})

test('a badge changes the sections column and nothing else', () => {
  const { publisher, take, present } = stack(IPAD)
  present()
  publisher.setChrome({ ...CHROME, badges: { comms: 4 } })
  const [message, ...others] = take()
  assert.deepEqual(others, [])
  assert.ok(message?.t === 'sections')
  assert.equal(message.items.find(({ key }) => key === 'comms')?.badge, 4)
})

test('another team is told everything again, and signing out clears the stack', () => {
  const { navigation, publisher, take, present } = stack(IPHONE)
  navigation.select('comms')
  present()
  navigation.begin(sessionOf({ generation: 'g2' }))
  navigation.select('comms')
  // The same revision of another team's list is another list.
  assert.deepEqual(kinds(present()), ['home', 'menu', 'stack'])
  publisher.leave(true)
  assert.deepEqual(take(), [{ t: 'reset', clearCached: true }])
})

test('an iOS stack keeps only top 2 active screens and 1 inactive tab live, and trims to top 1 in background', () => {
  const { navigation, publisher, present, history } = stack(IPHONE)
  present()
  navigation.open(room(1))
  navigation.open(`${room(1)}/info`)
  // Deep stack: [home (deferred), room(1) (page), room(1)/info (page)]
  const deep = history(present())
  assert.deepEqual(deep.entries.map(({ kind }) => kind), ['deferred', 'page', 'page'])
  assert.equal(deep.live?.length, 2)
  // Switching tabs keeps only 1 recent inactive tab (its top screen) alongside the active tab.
  for (const tab of ['comms', 'projects', 'dev']) {
    navigation.select(tab)
    present()
  }
  const active = publisher.needs(navigation.getView().state)
  assert.ok(active.screens.length <= 2)
  // Entering background trims to only the active tab's top screen without re-sending unchanged home/menu messages.
  navigation.select('channels')
  present()
  publisher.trimMemory(true)
  const bgMessages = present()
  assert.deepEqual(kinds(bgMessages), ['stack'])
  const bg = history(bgMessages)
  assert.deepEqual(bg.entries.map(({ kind }) => kind), ['deferred', 'deferred', 'page'])
  assert.equal(bg.live?.length, 1)
  // A memory warning must not restore buried screens while still backgrounded.
  publisher.trimMemory(false)
  assert.deepEqual(present(), [])
  publisher.setForeground(true)
  const fg = history(present())
  assert.deepEqual(fg.entries.map(({ kind }) => kind), ['deferred', 'page', 'page'])
})

const android = (layout: CoreLayout, kind: 'nessie' | 'family' = 'nessie') => {
  const app = open(layout, kind)
  const screens = new AndroidScreens()
  const present = (over?: Partial<CoreScene>) => {
    screens.present(app.scene(over))
    return screens.getView()
  }
  return { ...app, screens, present }
}
const shown = (layers: readonly AndroidLayer[]): boolean[] => layers.map(layer => layer.shown)

test("Android marks a tab's first screen, whose bar has the team where another has Back", () => {
  const { navigation, present } = android(ANDROID_PHONE)
  navigation.select('/projects')
  navigation.open('/projects/directory')
  const marks = present().screens.map(layer => [layer.palette.stackRoot, layer.shown])
  assert.deepEqual(marks.slice(0, 2), [['true', false], [undefined, true]])
})

test('Android keeps the screen beneath the open one, so Back shows it at once', () => {
  const { navigation, screens, present, key } = android(ANDROID_PHONE)
  navigation.open(room(1))
  navigation.open(`${room(1)}/info`)
  const top = key()
  const view = present()
  assert.equal(view.address, `${room(1)}/info`)
  assert.deepEqual(view.screens.map(layer => layer.owner).at(-1), `owner-of-${top}`)
  assert.deepEqual(shown(view.screens), [false, true])
  assert.deepEqual(screens.needs(navigation.getView().state).screens.map(({ path }) => path),
    [room(1), `${room(1)}/info`])
  navigation.back()
  assert.deepEqual(shown(present().screens), [false, true])
})

test('a sheet lies over the open screen, which stays drawn', () => {
  const { navigation, present } = android(ANDROID_PHONE)
  navigation.open(room(1))
  navigation.open('/compose/project')
  const view = present()
  assert.equal(view.sheet?.palette.sheet, 'true')
  assert.deepEqual(shown(view.screens), [false, true])
  assert.equal(view.address, room(1))
})

test('a list the core draws carries its rows, and another team never sees the rows of the last one', () => {
  const { navigation, present } = android(ANDROID_PHONE)
  navigation.select('comms')
  const rows = (label: string): CoreScene['menu'] => root =>
    ({ root, revision: 1, model: { id: root, label, entries: [] } })
  const list = (view: ReturnType<typeof present>) => view.screens.find(({ owner }) => owner === 'menu//comms')
  const first = list(present({ menu: rows('First team') }))
  assert.match(first?.column ?? '', /First team/)
  assert.deepEqual(first?.palette, { menuTitle: 'Clients', menuLeading: 'team' })
  assert.match(list(present({ menu: rows('Second team') }))?.column ?? '', /Second team/)
})

test('a wide display has the list beside the screen, and none beside a section without one', () => {
  const { navigation, present } = android(ANDROID_WIDE)
  navigation.select('comms')
  assert.equal(present().list?.owner, 'menu//comms')
  navigation.select('projects')
  assert.equal(present().list?.owner, `owner-of-${LIST_SCREEN}`)
  navigation.select('knowledge')
  assert.equal(present().list, null)
})

test('only the tabs used last stay built, and signing out leaves no view', () => {
  const { navigation, screens, present } = android(ANDROID_PHONE)
  let heard = 0
  screens.subscribe(() => { heard += 1 })
  for (const tab of ['comms', 'projects', 'dev', 'admin', 'knowledge']) {
    navigation.select(tab)
    present()
  }
  assert.equal(present().screens.length, KEPT_TABS)
  assert.ok(heard > 0)
  screens.leave()
  assert.deepEqual(screens.getView(), { address: null, list: null, screens: [], sheet: null })
})

test('a screen that cannot draw its address says so under its own Back', () => {
  const { navigation, present, key } = android(ANDROID_PHONE)
  navigation.open(room(1))
  navigation.markMissing(key())
  const palette = present().screens.at(-1)?.palette
  assert.ok(palette?.missingTitle && palette.missingMessage)
})

test('Android drops hidden layers and sidebar when backgrounded or trimmed, and restores on foreground', () => {
  const { navigation, screens, present } = android(ANDROID_WIDE)
  navigation.open(room(1))
  present()
  navigation.select('comms')
  present()
  navigation.select('projects')
  const before = present()
  assert.ok(before.list !== null)
  assert.ok(before.screens.length >= 2)

  screens.setForeground(false)
  const bg = present()
  assert.equal(bg.list, null)
  assert.equal(bg.screens.length, 1)
  assert.equal(bg.screens[0]?.shown, true)

  screens.setForeground(true)
  const restored = present()
  assert.ok(restored.list !== null)
  assert.equal(restored.screens.length, 1)

  navigation.select('comms')
  assert.ok(present().screens.length >= 2)

  screens.trimMemory()
  const trimmed = present()
  assert.equal(trimmed.screens.length, 1)
  assert.equal(trimmed.screens[0]?.shown, true)
})

test('Android low-RAM tab cap bounds kept recent tabs in foreground', () => {
  const app = open(ANDROID_PHONE)
  const screens = new AndroidScreens(2)
  for (const tab of ['comms', 'projects', 'dev', 'admin']) {
    app.navigation.select(tab)
    screens.present(app.scene())
  }
  assert.equal(screens.getView().screens.length, 2)
})
