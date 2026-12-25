import assert from 'node:assert/strict'
import test from 'node:test'
import type { AdminHostHandle } from '../admin-host'
import { accountOf, ANDROID_PHONE, faults, id, IPAD, IPHONE, room, sessionOf, settled } from './core-fixtures'
import { ScreenActions, type ActionHost } from './navigation/actions'
import type { CoreLayout } from './navigation/address'
import { NavigationController } from './navigation/controller'
import { HOLD_SCREEN } from './navigation/hold'
import { stackOf, topOf } from './navigation/reducer'
import { HOME_SCREEN } from './navigation/scene'

const setUp = (layout: CoreLayout = IPHONE, over: Partial<ActionHost> = {}) => {
  const navigation = new NavigationController({ app: 'nessie', layout, locale: 'en-GB', save: () => undefined })
  navigation.begin(sessionOf())
  const { report, messages } = faults()
  const did: string[] = []
  const note = (what: string) => () => { did.push(what) }
  const work = (what: string) => (): Promise<void> => {
    did.push(what)
    return Promise.resolve()
  }
  const actions = new ScreenActions({
    // An owner is named after its visit here, and `gone` has closed.
    navigation, grants: { visit: owner => owner === 'gone' ? null : owner },
    session: () => sessionOf(),
    accounts: () => Promise.resolve([accountOf(null, 'ada'), accountOf('b'.repeat(16), 'bea')]),
    sendAccounts: (owner, json) => { did.push(`accounts ${owner} ${json}`) },
    switchAccount: account => work(`account ${account.user.id}`)(),
    switchTeam: teamId => work(`team ${teamId}`)(),
    signOut: work('sign-out'), renew: work('renew'), admin: () => null,
    follow: url => { did.push(`follow ${url}`) },
    editing: (owner, busy) => { did.push(`editing ${owner} ${String(busy)}`) },
    openTeamPicker: note('team-picker'),
    openBrowser: work('open-browser'),
    showBrowser: (screen, thread) => { did.push(`browser ${screen} ${thread}`.trim()) },
    sent: value => { did.push(`sent ${value}`) },
    pictureReplaced: note('picture-replaced'),
    access: () => ({ again: note('check-access'), dismiss: note('dismiss-billing') }),
    change: (setting, value) => { did.push(`${setting} ${value}`.trim()) },
    report, ...over,
  })
  const state = () => navigation.getView().state
  const top = () => topOf(state())?.key ?? ''
  return {
    navigation, actions, did, messages, top, state,
    addresses: () => stackOf(state()).map(({ address }) => address),
    /** A request of the screen on top, unless another one is named. */
    ask: (request: string, value = '', owner = top()) => actions.handle({ owner, id: request, value }),
  }
}

test('a tap opens its address, and only the screen a person can touch may ask', () => {
  const { ask, addresses, top } = setUp()
  const channels = top()
  ask('navigate', room(1))
  assert.deepEqual(addresses(), ['/channels', room(1)])
  ask('navigate', room(2), channels)
  ask('navigate', room(2), 'gone')
  assert.deepEqual(addresses(), ['/channels', room(1)])
  ask('navigate', room(3), HOME_SCREEN)
  assert.equal(addresses().at(-1), room(3))
})

test('beside its list every screen of the open tab can be touched, and a sheet covers them all', () => {
  const { ask, navigation, state, top } = setUp(IPAD)
  navigation.open(room(1))
  const detail = top()
  ask('navigate', '/compose/project')
  assert.equal(state().sheet?.address, '/compose/project')
  ask('navigate', room(2), detail)
  assert.equal(top(), detail)
  ask('close', '', state().sheet?.key)
  assert.equal(state().sheet, null)
  assert.equal(top(), detail)
})

test('the screen that says why access is held can be touched over everything, and leads to billing', () => {
  const { ask, addresses, did, navigation, state } = setUp()
  navigation.open('/account-menu')
  ask('check-access', '', HOLD_SCREEN)
  ask('logout', '', HOLD_SCREEN)
  ask('navigate', '/admin/billing', HOLD_SCREEN)
  assert.deepEqual(did, ['check-access', 'sign-out'])
  assert.deepEqual([addresses().at(-1), state().sheet], ['/admin/billing', null])
})

test('a covered screen may still take a newer session, and say that nobody writes on it now', () => {
  const { ask, did, top } = setUp()
  const channels = top()
  ask('navigate', room(1))
  ask('renew', '', channels)
  ask('defer-push', 'false', channels)
  ask('message-sent', 'thread/message', channels)
  ask('logout', '', channels)
  assert.deepEqual(did, ['renew', `editing ${channels} false`])
})

test('Android’s Back closes a step inside an Admin screen before the screen', () => {
  let steps = 1
  const admin = { back: () => steps-- > 0, perform: () => undefined } as unknown as AdminHostHandle
  const { navigation, actions, addresses } = setUp(ANDROID_PHONE, { admin: () => admin })
  navigation.select('admin')
  navigation.open('/admin/agents')
  assert.equal(actions.leave(), true)
  assert.deepEqual(addresses(), ['/admin', '/admin/agents'])
  assert.equal(actions.leave(), true)
  assert.deepEqual(addresses(), ['/admin'])
  // UIKit has popped the screen by the time it asks.
  steps = 1
  const ios = setUp(IPHONE, { admin: () => admin })
  ios.navigation.open(room(1))
  ios.ask('back')
  assert.deepEqual(ios.addresses(), ['/channels'])
  assert.equal(steps, 1)
})

test('a pull on a shared Admin screen reads it again through its controller, and only from the screen on top',
  async () => {
    let reads = 0
    const admin = { refresh: () => { reads++; return Promise.resolve() } } as unknown as AdminHostHandle
    const { ask } = setUp(IPHONE, { admin: () => admin })
    ask('refresh', '', 'gone')
    await settled()
    assert.equal(reads, 0)
    ask('refresh')
    await settled()
    assert.equal(reads, 1)
    // A screen the controllers do not draw has nothing to read again, and nothing is reported.
    const plain = setUp(IPHONE)
    plain.ask('refresh')
    await settled()
    assert.deepEqual(plain.messages(), [])
  })

test('a message and a new thing open at their own addresses', () => {
  const { ask, addresses, state } = setUp()
  ask('present-message', [id(1), id(2), id(3), id(4)].join('/'))
  assert.equal(addresses().at(-1), `/channels/${id(1)}/threads/${id(2)}/replies/${id(3)}?message=${id(4)}`)
  ask('present-message', 'nonsense')
  ask('navigate', room(1))
  ask('create', 'channel:p1')
  assert.equal(state().sheet?.address, '/compose/channel?projectId=p1')
})

test('a deleted contact list does not stay open beneath the sheet that deleted it', () => {
  const { navigation, ask, addresses, state } = setUp()
  navigation.select('comms')
  navigation.open('/comms/customers?view=people&list=l1')
  navigation.open('/compose/clients-list?delete=l1')
  ask('confirm', '', state().sheet?.key)
  assert.equal(state().sheet, null)
  assert.equal(addresses().at(-1), '/comms/customers?view=people')
})

test('a screen that cannot draw its address says so, and names no person or record in the report', () => {
  const { ask, state, messages } = setUp()
  ask('navigate', room(1))
  ask('open-or-missing', room(1))
  assert.equal(topOf(state())?.missing, true)
  assert.equal(messages().length, 1)
  assert.doesNotMatch(messages().join(), new RegExp(id(1)))
  const other = setUp()
  other.ask('open-or-missing', '/admin/agents')
  assert.equal(topOf(other.state())?.address, '/admin/agents')
  assert.deepEqual(other.messages(), [])
})

test('the account sheet lists the other people of this device, and opens only one of those', async () => {
  const { ask, did } = setUp()
  ask('accounts')
  await settled()
  assert.match(did[0] ?? '', /"bea"/)
  assert.doesNotMatch(did[0] ?? '', /"ada"/)
  ask('switch-account', 'nobody')
  ask('switch-account', 'bea')
  await settled()
  assert.deepEqual(did.slice(1), ['account bea'])
})

test('the account sheet still answers when the accounts cannot be read', async () => {
  const { ask, did, messages, top } = setUp(IPHONE, { accounts: () => Promise.reject(new Error('locked')) })
  ask('accounts')
  await settled()
  assert.deepEqual(did, [`accounts ${top()} []`])
  assert.deepEqual(messages(), ['locked'])
})

test('requests for the app itself reach their owner, and one nobody answers is reported', () => {
  const { ask, did, messages } = setUp()
  ask('switch-team', 'team-2')
  ask('team-picker')
  ask('focus')
  ask('language', 'cs')
  ask('text-size', 'large')
  ask('logout')
  ask('renew')
  ask('picture-replaced')
  assert.deepEqual(did, [
    'team team-2', 'team-picker', 'focus', 'language cs', 'text-size large', 'sign-out', 'renew', 'picture-replaced',
  ])
  ask('ready')
  assert.deepEqual(messages(), [])
  ask('dance')
  assert.match(messages().join(), /dance/)
})
