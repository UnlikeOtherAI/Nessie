import assert from 'node:assert/strict'
import test from 'node:test'
import { IPHONE, meOf, room, sessionOf, settled } from './core-fixtures'
import { NavigationController, type SavedNavigation } from './navigation/controller'
import { stackOf, topOf } from './navigation/reducer'

const setUp = () => {
  const saved: SavedNavigation[] = []
  const navigation = new NavigationController({
    app: 'nessie', layout: IPHONE, locale: 'en-GB', save: value => { saved.push(value) },
  })
  const addresses = (tab?: string) => stackOf(navigation.getView().state, tab).map(({ address }) => address)
  const top = () => topOf(navigation.getView().state)
  return { navigation, saved, addresses, top }
}

test('an address that came before anybody was signed in opens once somebody is, with its parents', () => {
  const { navigation, addresses } = setUp()
  navigation.link(`${room(1)}/info`)
  assert.deepEqual(addresses(), [])
  navigation.begin(sessionOf())
  assert.deepEqual(addresses(), ['/channels', room(1), `${room(1)}/info`])
})

test('a renewal keeps every screen, and another team starts at its own first tab', () => {
  const { navigation, addresses } = setUp()
  navigation.begin(sessionOf())
  navigation.open(room(1))
  const { state } = navigation.getView()
  navigation.begin(sessionOf({ token: 'bearer-2' }))
  assert.deepEqual(navigation.getView().state.stacks.channels, state.stacks.channels)
  navigation.begin(sessionOf({ generation: 'g2', me: meOf({ team: 'team-2' }) }))
  assert.deepEqual(addresses(), ['/channels'])
})

test('a cold start reopens the history of the same person in the same team only', () => {
  const first = setUp()
  first.navigation.begin(sessionOf())
  first.navigation.open(room(1))
  const left = first.saved.at(-1) ?? null
  const same = setUp()
  same.navigation.begin(sessionOf({ generation: 'g9' }), left)
  assert.deepEqual(same.addresses(), ['/channels', room(1)])
  for (const me of [meOf({ user: 'grace' }), meOf({ team: 'team-2' }), meOf({ organization: 'org-2' })]) {
    const other = setUp()
    other.navigation.begin(sessionOf({ generation: 'g9', me }), left)
    assert.deepEqual(other.addresses(), ['/channels'])
  }
})

test('a section the team does not have leads to Channels, also from a saved history', () => {
  const first = setUp()
  first.navigation.begin(sessionOf())
  first.navigation.select('comms')
  first.navigation.open('/comms/inbox?view=all')
  const me = meOf({ sections: ['projects'] })
  const { navigation, addresses } = setUp()
  navigation.begin(sessionOf({ me }), first.saved.at(-1) ?? null)
  assert.equal(navigation.getView().state.selected, 'channels')
  assert.equal(navigation.getView().state.stacks.comms, undefined)
  navigation.open('/comms/inbox?view=all')
  assert.deepEqual(addresses(), ['/channels'])
})

test('an older settings address does not open a section the team switched off', () => {
  const { navigation, addresses } = setUp()
  navigation.begin(sessionOf({ me: meOf({ sections: ['projects'] }) }))
  navigation.open('/settings/usage')
  assert.deepEqual(addresses(), ['/channels'])
  navigation.open('/settings/keys')
  assert.deepEqual(addresses(), ['/channels', '/settings/security?tab=keys'])
})

test('a refused section says so and leaves the person where they are', () => {
  let refused = 0
  const navigation = new NavigationController({
    app: 'nessie', layout: IPHONE, locale: 'en-GB', save: () => undefined, refused: () => { refused += 1 },
  })
  const addresses = () => stackOf(navigation.getView().state).map(({ address }) => address)
  navigation.link('/finance')
  navigation.begin(sessionOf({ me: meOf({ sections: ['projects'] }) }))
  assert.deepEqual([refused, addresses()], [1, ['/channels']])
  navigation.open(room(1))
  navigation.open('/comms/inbox?view=all')
  assert.deepEqual([refused, addresses()], [2, ['/channels', room(1)]])
})

test('the server decides whether somebody without Admin opens People', async () => {
  let answer: boolean | null = null
  let asked = 0
  let refused = 0
  const navigation = new NavigationController({
    app: 'nessie', layout: IPHONE, locale: 'en-GB', save: () => undefined, refused: () => { refused += 1 },
    managesPeople: () => {
      asked += 1
      return Promise.resolve(answer)
    },
  })
  const top = () => topOf(navigation.getView().state)?.address
  navigation.begin(sessionOf({ me: meOf({ sections: ['projects'] }) }))
  for (const [says, expected] of [[null, 0], [false, 1]] as const) {
    answer = says
    navigation.open('/admin/people')
    await settled()
    assert.deepEqual([top(), refused], ['/channels', expected])
  }
  answer = true
  navigation.open('/admin/people')
  await settled()
  assert.equal(top(), '/admin/people')
  navigation.back()
  navigation.open('/admin/people')
  assert.deepEqual([top(), asked], ['/admin/people', 3])
})

const SECRETS = [
  '/settings/security?authorize=SECRET', '/settings/security?code=SECRET', '/settings/security/?code=SECRET',
  '/settings/security?authorize=SECRET&approvalOrg=SECRET&approvalTeam=SECRET', '/admin/security?code=SECRET',
  '/admin/personal/security?authorize=SECRET', '/settings/computers?create=1&code=SECRET',
  '/admin/computers?create=1&code=SECRET', '/settings/accounts#SECRET', `${room(1)}?incomingCall=SECRET`,
]

test('what works once is never written down, in the history or in what a cold start reads', () => {
  for (const address of SECRETS) {
    const { navigation, saved, top } = setUp()
    navigation.begin(sessionOf())
    navigation.open(address)
    const visit = top()
    assert.ok(visit && !visit.missing, address)
    assert.match(navigation.intentOf(visit.key) ?? '', /SECRET/, address)
    assert.doesNotMatch(JSON.stringify([navigation.getView(), saved]), /SECRET/, address)
    navigation.link(address)
    assert.doesNotMatch(JSON.stringify([navigation.getView(), saved]), /SECRET/, address)
  }
})

test('an instruction lasts for the first showing of its visit, and coming back does not run it again', () => {
  const { navigation, top } = setUp()
  navigation.begin(sessionOf())
  navigation.open('/settings/security?authorize=a')
  const key = top()?.key ?? ''
  assert.equal(navigation.intentOf(key), '/settings/security?authorize=a')
  // A sheet covers the screen and does not end its showing.
  navigation.open('/compose/project')
  navigation.back()
  assert.equal(navigation.intentOf(key), '/settings/security?authorize=a')
  navigation.open(room(1))
  navigation.back()
  assert.equal(top()?.key, key)
  assert.equal(navigation.intentOf(key), null)
})

test('an instruction ends when its screen goes on to the plain address, or when it is taken', () => {
  const { navigation, top } = setUp()
  navigation.begin(sessionOf())
  navigation.open('/settings/security?authorize=a')
  const key = top()?.key ?? ''
  navigation.open('/settings/security', 'replace')
  assert.equal(top()?.key, key)
  assert.equal(navigation.intentOf(key), null)
  navigation.open('/settings/security?authorize=b')
  assert.equal(top()?.key, key)
  assert.equal(navigation.takeIntent(key), '/settings/security?authorize=b')
  assert.equal(navigation.takeIntent(key), null)
})

test('a call names its conversation and rings from its instruction', () => {
  const { navigation, top } = setUp()
  navigation.begin(sessionOf())
  navigation.link(`${room(1)}?incomingCall=c1`)
  assert.equal(top()?.address, room(1))
  assert.equal(navigation.intentOf(top()?.key ?? ''), `${room(1)}?incomingCall=c1`)
})

test('signing out leaves nothing of the last person in memory', () => {
  const { navigation, addresses } = setUp()
  navigation.begin(sessionOf())
  navigation.open('/settings/security?authorize=a')
  const key = topOf(navigation.getView().state)?.key ?? ''
  navigation.end()
  assert.deepEqual(addresses(), [])
  assert.equal(navigation.getView().sections, null)
  assert.equal(navigation.intentOf(key), null)
  navigation.open(room(1))
  assert.deepEqual(addresses(), [])
})

test('a project shortcut joins the bar when its name is read, and only for the session that asked', () => {
  const { navigation } = setUp()
  const me = meOf({ order: ['project:p1', 'channels'] })
  navigation.begin(sessionOf({ me }))
  const keys = () => navigation.getView().sections?.tabs.map(({ key }) => key) ?? []
  assert.ok(!keys().includes('project:p1'))
  navigation.learn('g0', { projects: [{ id: 'p1', name: 'Rocket' }] })
  assert.ok(!keys().includes('project:p1'))
  navigation.learn('g1', { projects: [{ id: 'p1', name: 'Rocket' }] })
  assert.deepEqual(keys().slice(0, 2), ['project:p1', 'channels'])
})
