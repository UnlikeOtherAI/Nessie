import assert from 'node:assert/strict'
import test from 'node:test'
import type { ShellNotice } from './navigation/admin-shell'
import type { CoreServiceContext } from './contract'
import { answer, faults, id, IPHONE, sessionOf, settled } from './core-fixtures'
import { NavigationController } from './navigation/controller'
import { ActivityFeed, type SocketEvents } from './services/activity'
import { SessionWatch } from './services/session-watch'

const EXECUTOR = id(1)
const SESSION = id(2)

const setUp = (shared = false) => {
  const navigation = new NavigationController({ app: 'nessie', layout: IPHONE, locale: 'en-GB', save: () => undefined })
  navigation.begin(sessionOf())
  const { report } = faults()
  const sockets: SocketEvents[] = []
  const feed = new ActivityFeed({
    apiOrigin: 'https://api.example.com', report, wait: () => settled(),
    socket: (_url, events) => {
      sockets.push(events)
      return { send: () => undefined, close: () => undefined }
    },
  })
  const notices: ShellNotice[] = []
  const watch = new SessionWatch(feed, report)
  watch.attach({ adminShell: { notice: notice => { notices.push(notice) } }, navigation })
  const context: CoreServiceContext = {
    session: () => sessionOf(),
    navigation: { open: address => { navigation.open(address) }, back: () => undefined, select: () => undefined },
    onForeground: () => () => undefined,
    request: () => Promise.resolve(answer([{
      executorId: EXECUTOR, sessionId: SESSION, shared, agent: 'codex', title: 'Fix it', executorLabel: 'Mini',
    }])),
  }
  watch.service.start(context)
  const changed = async (status: string): Promise<void> => {
    sockets[0]?.message(JSON.stringify({
      type: 'event', event: 'executor.session.changed',
      data: { executorId: EXECUTOR, sessionId: SESSION, status, pending: null },
    }))
    await settled()
    await settled()
  }
  return { changed, notices }
}

test('a session that was working and now waits for its next message is said once', async () => {
  const { changed, notices } = setUp()
  await changed('working')
  await changed('waiting_for_input')
  await changed('waiting_for_input')
  assert.equal(notices.length, 1)
  assert.equal(notices[0]?.body.includes('Fix it'), true)
})

test('nothing is said about a session somebody shared', async () => {
  const { changed, notices } = setUp(true)
  await changed('working')
  await changed('failed')
  assert.equal(notices.length, 0)
})
