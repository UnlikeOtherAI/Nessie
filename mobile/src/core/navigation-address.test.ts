import assert from 'node:assert/strict'
import test from 'node:test'
import { ANDROID_PHONE, id, IPAD, IPHONE, room } from './core-fixtures'
import {
  callIn, canonicalAddress, isFullScreenTaskRoute, messageIn, publicAddress, wearsT3,
} from './navigation/address'
import { presenterOf, resolveAddress } from './navigation/presenter'
import { replacesEntry } from './navigation/replace'
import { confirmedAddress, creationAddress, messageAddress } from './navigation/requests'

test('an address lands where the web router would send it', () => {
  assert.equal(canonicalAddress('/', IPHONE), '/channels')
  assert.equal(canonicalAddress('/channels/threads', IPHONE), '/channels/inbox/threads')
  assert.equal(canonicalAddress('/comms', IPHONE), '/comms')
  assert.equal(canonicalAddress('/comms', IPAD), '/comms/dashboard')
})

test('a document, a folder and a space named in the query of Documents have an address of their own', () => {
  const written = (address: string) => canonicalAddress(address, IPHONE)
  assert.equal(written('/knowledge-base/pages/p1?spaceId=s1'), '/knowledge-base/pages/p1')
  assert.equal(written('/knowledge-base?spaceId=s1&pageId=p1&versionId=v2'), '/knowledge-base/pages/p1?versionId=v2')
  assert.equal(written('/knowledge-base?folder=f1'), '/knowledge-base/pages/f1')
  assert.equal(written('/knowledge-base?spaceId=s1'), '/knowledge-base/spaces/s1')
  assert.equal(written('/knowledge-base?view=list'), '/knowledge-base?view=list')
  // A file of a wireframe keeps its name, spaces and all.
  const file = '/knowledge-base/pages/p1?wfPackage=p1&wfFile=pages%2Four%20shop.yaml'
  assert.equal(resolveAddress(file, IPHONE)?.address, file)
  assert.equal(resolveAddress(file, IPHONE)?.missing, false)
})

test('an address keeps what a page asks of the next one', () => {
  for (const address of [
    `/admin/automations?agent=${id(1)}&new=1`,
    `/projects/${id(1)}/settings?section=boards`,
  ]) {
    for (const layout of [IPHONE, IPAD, ANDROID_PHONE]) assert.equal(resolveAddress(address, layout)?.address, address)
  }
  // A field no screen reads is left out, and the page still opens.
  assert.equal(resolveAddress(`/admin/automations?agent=${id(1)}&new=2`, IPHONE)?.address,
    `/admin/automations?agent=${id(1)}`)
})

test('unread links keep the selected channel or group on every device', () => {
  const unread = '/channels/inbox/unread'
  for (const layout of [IPHONE, IPAD, ANDROID_PHONE]) {
    for (const query of ['channelId=' + id(7), 'section=projects', 'section=direct', 'section=shared']) {
      const path = unread + '?' + query
      assert.equal(resolveAddress(path, layout)?.address, path)
      assert.equal(resolveAddress(path, layout)?.missing, false)
    }
    assert.equal(resolveAddress(unread + '?channelId=invalid', layout)?.address, unread)
  }
})

test('a link the server writes opens its screen', () => {
  const channel = room(1)
  assert.equal(canonicalAddress(`${channel}?rootMessageId=${id(2)}`, IPHONE), channel)
  assert.equal(canonicalAddress(`/threads?threadId=${id(2)}`, IPHONE), '/threads')
  assert.equal(canonicalAddress(`/projects/${id(1)}?taskId=${id(2)}`, IPHONE), `/projects/${id(1)}?task=${id(2)}`)
})

test('only an address inside the app is one', () => {
  for (const value of ['https://evil.example/', '//evil.example', 'channels', '/a\\b', '/a\nb', 7, null, undefined]) {
    assert.equal(canonicalAddress(value, IPHONE), null)
  }
  assert.equal(canonicalAddress('/knowledge-base/pages/%E0%A4%A', IPHONE), null)
})

test('a one-time instruction never stays in an address', () => {
  assert.equal(publicAddress('/admin/security?authorize=a&code=b&tab=programs'), '/admin/security?tab=programs')
  assert.equal(publicAddress(`${room(1)}?incomingCall=c1&tab=files`), `${room(1)}?tab=files`)
  assert.equal(publicAddress(`${room(1)}?acceptCall=c1`), room(1))
  assert.equal(publicAddress('/admin/computers?create=1&code=ABCD'), '/admin/computers?create=1')
  assert.equal(publicAddress('/channels#pair=ABCD'), '/channels')
  // The same word means something else on another page.
  assert.equal(publicAddress('/search?query=code&code=1'), '/search?query=code&code=1')
})

test('a call is read from a conversation only, and an accepted one says so', () => {
  const channel = room(1).split('/')[2]
  assert.deepEqual(callIn(`${room(1)}?incomingCall=c1`), { id: 'c1', channel, accept: false })
  assert.deepEqual(callIn(`${room(1)}/info?acceptCall=c1`), { id: 'c1', channel, accept: true })
  assert.equal(callIn(room(1)), null)
  assert.equal(callIn('/admin/security?incomingCall=c1'), null)
})

test('a message is named by either of its two parameters, and by an id only', () => {
  assert.equal(messageIn(`${room(1)}?message=${id(9)}`), id(9))
  assert.equal(messageIn(`${room(1)}?messageId=${id(9)}`), id(9))
  assert.equal(messageIn(`${room(1)}?message=first`), undefined)
})

test('each address has one presenter for the platform and its layout', () => {
  assert.equal(presenterOf('/channels', IPHONE), 'menu')
  assert.equal(presenterOf('/comms', IPHONE), 'menu')
  // Dev's sessions are a list screen of their own, also where Dev's menu has a column.
  for (const layout of [IPHONE, IPAD, ANDROID_PHONE]) assert.equal(presenterOf('/dev/sessions', layout), 'menu')
  assert.equal(presenterOf(room(1), IPHONE), 'chat')
  assert.equal(presenterOf('/comms/inbox?view=all', IPHONE), 'page')
  assert.equal(presenterOf('/compose/project', IPHONE), 'sheet')
  assert.equal(presenterOf('/compose/website', ANDROID_PHONE), 'sheet')
  assert.equal(presenterOf('/channels/new', IPHONE), 'sheet')
  assert.equal(presenterOf('/channels/new', ANDROID_PHONE), 'page')
  assert.equal(presenterOf('/no-such-page', IPHONE), null)
})

test('an address without a presenter is a missing screen and never something else', () => {
  assert.deepEqual(resolveAddress('/no-such-page', IPHONE),
    { address: '/no-such-page', presenter: 'page', missing: true })
  assert.equal(resolveAddress('https://evil.example/', IPHONE), null)
})

test('a query field no screen reads is dropped, as the web ignores it', () => {
  const shown = (address: string, layout = IPHONE) => {
    const target = resolveAddress(address, layout)
    return target?.missing ? 'missing' : target?.address
  }
  for (const layout of [IPHONE, IPAD, ANDROID_PHONE]) {
    assert.equal(shown('/dev/machines?view=monitor&utm_source=mail', layout), '/dev/machines?view=monitor')
    assert.equal(shown('/projects/p1?task=t1&colour=red', layout), '/projects/p1?task=t1')
    assert.equal(shown('/finance/live/month-end?month=someday', layout), '/finance/live/month-end')
    assert.equal(shown('/threads?sort=new', layout), '/threads')
    assert.equal(shown('/finance/live/month-end?month=2026-01&month=2026-02', layout),
      '/finance/live/month-end?month=2026-01')
  }
  assert.equal(shown('/no-such-page?view=all'), 'missing')
})

test('a file filter carries only the conversation named in the address', () => {
  const address = room(1) + '/threads/' + id(2) + '?tab=files&files-view=thread'
  for (const layout of [IPHONE, IPAD, ANDROID_PHONE]) {
    assert.equal(resolveAddress(address, layout)?.address, address)
    assert.equal(resolveAddress(address, layout)?.missing, false)
  }
})

test('a web Files page keeps its starting point in a room and a named chat', () => {
  const cursor = '&files-cursor=after_200-a&files-page=2&files-trail=after_100&files-scope='
  const channel = room(1) + '?tab=files' + cursor + id(1)
  const thread = room(1) + '/threads/' + id(2) + '?tab=files&files-view=thread' + cursor + id(2)
  for (const layout of [IPHONE, IPAD, ANDROID_PHONE]) {
    for (const address of [channel, thread]) {
      assert.deepEqual(resolveAddress(address, layout), { address, presenter: 'chat', missing: false })
      assert.equal(resolveAddress(address + '&utm_source=mail', layout)?.address, address)
    }
    const messages = room(1) + '?tab=messages'
    assert.equal(resolveAddress(messages + cursor + id(1), layout)?.address, messages)
    assert.equal(resolveAddress(room(1) + '?tab=files&files-cursor=%2F', layout)?.address, room(1) + '?tab=files')
  }
})

test('a tool opened from a named conversation retains the same conversation', () => {
  for (const layout of [IPHONE, IPAD, ANDROID_PHONE]) {
    for (const tool of ['browser?take=' + id(5), 'conversations']) {
      const address = room(1) + '/threads/' + id(2) + '/tools/' + tool
      assert.deepEqual(resolveAddress(address, layout), { address, presenter: 'page', missing: false })
    }
  }
})

test('the browser tool keeps which browser to take control of', () => {
  const address = `${room(1)}/tools/browser?take=${id(5)}`
  for (const layout of [IPHONE, ANDROID_PHONE]) assert.equal(resolveAddress(address, layout)?.address, address)
})

test('a browser in a window of its own opens as a screen, by an id only', () => {
  const address = `/browser-window/${id(5)}`
  for (const layout of [IPHONE, IPAD, ANDROID_PHONE]) {
    assert.deepEqual(resolveAddress(address, layout), { address, presenter: 'page', missing: false })
    assert.equal(resolveAddress(`${address}?utm_source=mail`, layout)?.address, address)
    assert.equal(resolveAddress('/browser-window/session-1', layout)?.missing, true)
  }
})

test('a page that needs a field keeps it and drops the rest', () => {
  assert.equal(resolveAddress(`/finance/live/cash/accounts?proposal=${id(4)}&from=mail`, IPHONE)?.address,
    `/finance/live/cash/accounts?proposal=${id(4)}`)
})

test('a filter or a tab of the same screen replaces it, another record does not', () => {
  assert.equal(replacesEntry('/comms/inbox?view=all', '/comms/inbox?view=mine', IPHONE), true)
  assert.equal(replacesEntry('/comms/inbox?view=all', '/comms/conversations/c1', IPHONE), false)
  assert.equal(replacesEntry('/projects/p1/board', '/projects/p1/backlog', IPHONE), true)
  assert.equal(replacesEntry('/projects/p1/board', '/projects/p2/board', IPHONE), false)
  assert.equal(replacesEntry('/dev/machines', '/dev/machines?view=monitor', IPHONE), true)
  assert.equal(replacesEntry('/channels', room(1), IPHONE), false)
  assert.equal(replacesEntry('/channels/new', room(1), ANDROID_PHONE), true)
})

test('the link of a board-source alert is replaced by the settings of the board it finds', () => {
  const link = '/projects/p1/settings?section=sources&source=s1'
  const board = '/projects/p1/boards/b1/settings?tab=sources&source=s1'
  for (const layout of [IPHONE, IPAD, ANDROID_PHONE]) {
    assert.equal(resolveAddress(link, layout)?.address, link)
    assert.equal(resolveAddress(board, layout)?.address, board)
    assert.equal(canonicalAddress('/projects/p1/settings?section=sources', layout),
      '/projects/p1/settings?section=boards')
    assert.equal(replacesEntry(link, board, layout), true)
    assert.equal(replacesEntry(link, '/projects/p1/settings?section=boards', layout), true)
    assert.equal(replacesEntry(link, '/projects/p2/boards/b1/settings?tab=sources', layout), false)
    // From the Boards section it is a screen of its own, and Back returns to the section.
    assert.equal(replacesEntry('/projects/p1/settings?section=boards', board, layout), false)
  }
})

test('a ticket closed over a project overview leaves the overview in its place', () => {
  assert.equal(replacesEntry('/projects/p1?task=t1', '/projects/p1', IPHONE), true)
  assert.equal(replacesEntry('/projects/p1?task=t1', '/projects/p1?task=t2', ANDROID_PHONE), true)
  assert.equal(replacesEntry('/projects/p1?task=t1', '/projects/p2/board?task=t2', IPHONE), false)
})

test('what a list asks to create becomes an address, and an unknown wish does not', () => {
  assert.equal(creationAddress('message'), '/channels/new')
  assert.equal(creationAddress('ticket'), '/compose/ticket')
  assert.equal(creationAddress('website'), '/compose/website')
  assert.equal(creationAddress('agent'), '/admin/agents/new')
  assert.equal(creationAddress('channel:p1'), '/compose/channel?projectId=p1')
  assert.equal(creationAddress('channel:p1&x=1'), null)
  assert.equal(creationAddress('invoice'), null)
})

test('a message opens in its thread, and a reply in the replies of its first message', () => {
  const thread = `${room(1)}/threads/${id(2)}`
  assert.equal(messageAddress([id(1), id(2), id(3), id(3)].join('/')), `${thread}?message=${id(3)}`)
  assert.equal(messageAddress([id(1), id(2), id(3), id(4)].join('/')), `${thread}/replies/${id(3)}?message=${id(4)}`)
  assert.equal(messageAddress([id(1), id(2), id(3)].join('/')), null)
  assert.equal(messageAddress(`${id(1)}/${id(2)}/${id(3)}/admin`), null)
})

test('only the deleted list takes the person away from its own page', () => {
  const sheet = '/compose/clients-list?delete=l1'
  assert.equal(confirmedAddress(sheet, '/comms/customers?list=l1'), '/comms/customers?view=people')
  assert.equal(confirmedAddress(sheet, '/comms/customers?list=l2'), null)
  assert.equal(confirmedAddress('/compose/clients-list', '/comms/customers'), null)
  assert.equal(confirmedAddress('/compose/project', '/projects'), null)
})

test('a prepared message takes the whole phone and leaves a tablet its navigation', () => {
  for (const path of [`/comms/outbox/${id(1)}`, '/comms/outbox/id?view=to_review']) {
    assert.equal(isFullScreenTaskRoute(path, false), true, path)
    assert.equal(isFullScreenTaskRoute(path, true), false, path)
  }
  for (const path of ['/comms/outbox', '/comms/outbox/', '/comms/outbox?view=sent', '/comms/inbox/id', '/channels']) {
    assert.equal(isFullScreenTaskRoute(path, false), false, path)
  }
  for (const tablet of [true, false]) assert.equal(isFullScreenTaskRoute('/channels/new', tablet), true)
})

test('a coding session takes the whole phone, on T3 paper, and its list keeps the tabs', () => {
  const sessions = ['/dev/t3/one/two', '/dev/one/two?source=local-t3', '/admin/computers/one/sessions/two?source=local-t3']
  for (const path of sessions) {
    assert.deepEqual([isFullScreenTaskRoute(path, false), wearsT3(path, false)], [true, true], path)
    assert.deepEqual([isFullScreenTaskRoute(path, true), wearsT3(path, true)], [false, false], path)
  }
  assert.deepEqual([isFullScreenTaskRoute('/dev/sessions', false), wearsT3('/dev/sessions', false)], [false, true])
  for (const path of ['/dev', '/dev/machines', '/dev/one/two?source=codex', '/dev/computers/one?view=sessions']) {
    assert.deepEqual([isFullScreenTaskRoute(path, false), wearsT3(path, false)], [false, false], path)
  }
})
