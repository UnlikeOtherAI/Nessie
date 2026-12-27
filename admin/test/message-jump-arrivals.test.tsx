import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router-dom'
import { useMessageJump } from '../src/components/features/channels/useMessageJump'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { installLoginRecoveryDom } from './support/login-recovery-dom'

test('a retained feed never replays an old alert after another link, Back or a conversation switch', async t => {
  const dom = new JSDOM('<main></main>', { url: 'https://nessie.test/' })
  const restore = installLoginRecoveryDom(dom)
  activateTeamContent({ apiOrigin: 'https://nessie.test', organizationId: 'org', teamId: 'team', userId: 'me' })
  const host = dom.window.document.querySelector('main')!
  const root = createRoot(host)
  const reads: string[] = []
  const feed = '/channels/c/threads/a'
  const other = '/channels/c/threads/b'
  const Reader = () => {
    const { pathname } = useLocation()
    const { revealMessageId } = useMessageJump({
      container: host,
      enabled: !pathname.includes('/replies/'),
      loaded: true,
      messages: [],
      history: {
        failed: false, hasMore: true, isLoading: false, itemCount: 0, pageCount: 1,
        // Leave the target off the first page. A retired request must never
        // ask the next conversation for its history.
        loadMore: async () => { reads.push(pathname) },
      },
      releasePin: () => undefined,
      scopeKey: pathname.split('/replies/')[0]!,
    })
    return <span>{revealMessageId}</span>
  }
  const router = createMemoryRouter([{ path: '*', element: <Reader /> }], {
    initialEntries: [feed + '?messageId=alert'],
  })
  t.after(async () => {
    await act(async () => root.unmount())
    router.dispose()
    retireTeamContent()
    restore()
    dom.window.close()
  })
  const open = async (path: string) => act(async () => { await router.navigate(path) })
  await act(async () => root.render(<RouterProvider router={router} />))
  assert.equal(host.textContent, 'alert')
  assert.equal(router.state.location.search, '')
  await open(feed + '?message=copied')
  assert.equal(host.textContent, 'copied')
  await open(other)
  assert.equal(host.textContent, '')
  assert.deepEqual(reads, [feed, feed])
  await act(async () => { await router.navigate(-1) })
  assert.equal(host.textContent, 'copied')
  await act(async () => { await router.navigate(-1) })
  assert.equal(host.textContent, '')
  await open(feed + '?messageId=alert')
  assert.equal(host.textContent, 'alert')
  await open(feed + '/replies/another')
  await act(async () => { await router.navigate(-1) })
  assert.equal(host.textContent, '')
  assert.deepEqual(reads, [feed, feed, feed, feed])
})
