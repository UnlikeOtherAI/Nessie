import assert from 'node:assert/strict'
import test from 'node:test'
import type { CoreServiceContext } from './contract'
import { answer, faults, id, IPHONE, room, sessionOf, settled } from './core-fixtures'
import { NavigationController } from './navigation/controller'
import { stackOf } from './navigation/reducer'
import { ActivityFeed, type SocketEvents } from './services/activity'
import { PageFollow } from './services/page-follow'

const THREAD = id(7)
const MESSAGE = id(8)
const PEOPLE = '/admin/people'

const setUp = () => {
  const navigation = new NavigationController({
    app: 'nessie', layout: IPHONE, locale: 'en-GB', save: () => undefined,
  })
  navigation.begin(sessionOf())
  const { messages, report } = faults()
  const sockets: Array<SocketEvents & { live: boolean; url: string; protocols?: string[] }> = []
  const feed = new ActivityFeed({
    apiOrigin: 'https://api.example.com', report, wait: () => settled(),
    socket: (url, events, protocols) => {
      const socket = { ...events, live: true, url, protocols }
      sockets.push(socket)
      return { send: () => undefined, close: () => { socket.live = false } }
    },
  })
  const follow = new PageFollow(feed)
  follow.attach({ navigation })
  let foreground: (value: boolean) => void = () => undefined
  const context: CoreServiceContext = {
    session: () => sessionOf(),
    navigation: {
      open: address => { navigation.open(address) },
      back: () => undefined, select: () => undefined,
    },
    onForeground: listener => {
      foreground = listener
      return () => undefined
    },
    request: () => Promise.resolve(answer({})),
  }
  const stop = follow.service.start(context)
  return {
    navigation, follow, messages, sockets,
    foreground: (value: boolean) => { foreground(value) },
    stop,
    listening: () => sockets.some(socket => socket.live),
    addresses: () => stackOf(navigation.getView().state).map(({ address }) => address),
    /** The server says an agent opened a page for this message. */
    page: (path: string, messageId = MESSAGE) => {
      for (const socket of sockets.filter(({ live }) => live)) {
        socket.message(JSON.stringify({
          type: 'event', event: 'page.open', data: { messageId, threadId: THREAD, path },
        }))
      }
    },
  }
}

test('the phone a message was written on follows the agent to the page', () => {
  const { addresses, follow, listening, navigation, page } = setUp()
  navigation.open(room(1))
  assert.equal(listening(), false)
  follow.remember(`${THREAD}/${MESSAGE}`)
  assert.equal(listening(), true)
  page(PEOPLE, id(9))
  assert.deepEqual(addresses(), ['/channels', room(1)])
  page(PEOPLE)
  assert.notDeepEqual(addresses(), ['/channels', room(1)])
  assert.equal(listening(), false)
})

test('somebody who moved on is left alone, and coming back listens again', () => {
  const { addresses, follow, listening, navigation, page, sockets } = setUp()
  navigation.open(room(1))
  follow.remember(`${THREAD}/${MESSAGE}`)
  navigation.back()
  assert.equal(listening(), false)
  page(PEOPLE)
  assert.deepEqual(addresses(), ['/channels'])
  navigation.open(room(1))
  assert.equal(listening(), true)
  assert.equal(sockets.length, 2)
})

test('a first message is followed in the conversation it opened', () => {
  const { addresses, follow, listening, navigation, page } = setUp()
  navigation.open('/channels/new')
  follow.remember(`${THREAD}/${MESSAGE}`)
  // Neither the new-message screen, a second time included, nor the list beneath it is the conversation.
  assert.equal(listening(), false)
  navigation.back()
  assert.equal(listening(), false)
  page(PEOPLE)
  assert.deepEqual(addresses(), ['/channels'])
  navigation.open('/channels/new')
  assert.equal(listening(), false)
  navigation.back()
  navigation.open(`${room(1)}/threads/${THREAD}`)
  assert.equal(listening(), true)
})

test('only an address of the app is opened, and nothing in the background', () => {
  const { addresses, follow, foreground, listening, navigation, page } = setUp()
  navigation.open(room(1))
  follow.remember(`${THREAD}/${MESSAGE}`)
  for (const path of ['https://example.com/', '//example.com', '/channels/../admin', '/no-such-page', '']) page(path)
  assert.deepEqual(addresses(), ['/channels', room(1)])
  foreground(false)
  assert.equal(listening(), false)
  foreground(true)
  assert.equal(listening(), true)
})

test('activity socket authenticates via Sec-WebSocket-Protocol without putting the bearer token in the URL', () => {
  const { follow, navigation, sockets } = setUp()
  navigation.open(room(1))
  follow.remember(`${THREAD}/${MESSAGE}`)
  assert.equal(sockets.length, 1)
  assert.equal(sockets[0]?.url, 'wss://api.example.com/api/v1/messaging/activity')
  assert.deepEqual(sockets[0]?.protocols, ['nessie.bearer', sessionOf().token])
})

test('nothing is remembered for the next person', () => {
  const { follow, listening, navigation, stop } = setUp()
  navigation.open(room(1))
  follow.remember(`${THREAD}/${MESSAGE}`)
  stop()
  assert.equal(listening(), false)
  follow.remember('')
  follow.remember(THREAD)
  assert.equal(listening(), false)
})
