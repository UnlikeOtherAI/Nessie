import assert from 'node:assert/strict'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { waitForStackSettled } from '../navigation/lib/freeze.mjs'
import { channels, createSidebarMenuFixtures, ids } from './fixtures.mjs'

// Real Channels shell and navigation. Hold the requests at the HTTP boundary
// so neither a fast local server nor a retry can hide a stale selection.
export const verifyMessageSearch = async (browser) => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-GB' })
  const fixtures = createSidebarMenuFixtures()
  const room = channels.find(channel => channel.id === ids.watercooler)
  const conversation = '/channels/' + room.id
  const thread = conversation + '/threads/' + room.defaultThreadId
  const messages = '/api/v1/messaging/threads/' + room.defaultThreadId + '/messages'
  const root = {
    id: '33333333-3333-4333-8333-000000003001', threadId: room.defaultThreadId,
    role: 'user', userId: ids.jakub, content: 'Meeting agenda', replyCount: 2,
    createdAt: new Date(Date.now() - 60_000).toISOString(), attachmentCount: 0,
  }
  const reply = { ...root, id: '33333333-3333-4333-8333-000000003002', content: 'Meeting notes',
    createdAt: new Date().toISOString(), replyCount: 0, rootMessageId: root.id }
  const delayed = { ...reply, id: '33333333-3333-4333-8333-000000003003', content: 'Meeting recap' }
  const hit = message => ({
    id: message.id, threadId: message.threadId, channelId: room.id, channelLabel: room.label,
    authorName: 'Jakub Rafaj', snippet: message.content, createdAt: message.createdAt,
  })
  let failSearch = true
  let releaseLookup
  const lookup = new Promise(resolve => { releaseLookup = resolve })
  let releaseSearch
  const pending = new Promise(resolve => { releaseSearch = resolve })
  let releaseReply
  const heldReply = new Promise(resolve => { releaseReply = resolve })
  await page.addInitScript(() => localStorage.setItem('nessie.admin.token', 'sidebar-menus-fixture'))
  await page.route('**/api/**', async route => {
    const { pathname, searchParams } = new URL(route.request().url())
    if (pathname === '/api/v1/messaging/channels/' + room.id + '/messages/search') {
      const term = searchParams.get('query')
      if (term === 'empty') await pending
      if (term === 'notes' && failSearch) {
        return route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Offline' } } })
      }
      const data = { notes: [hit(reply)], agenda: [hit(root)], recap: [hit(delayed)] }[term] ?? []
      return route.fulfill({ json: { data } })
    }
    if (pathname === '/api/v1/messaging/channels/' + room.id + '/files') {
      return route.fulfill({ json: { data: [], meta: { hasMore: false, nextCursor: null, prevCursor: null } } })
    }
    if (pathname === messages) {
      const data = searchParams.get('rootMessageId') === root.id ? [reply, delayed] : [root]
      return route.fulfill({ json: { data, meta: { hasMore: false, nextCursor: null, prevCursor: null } } })
    }
    if (pathname === messages + '/' + root.id) {
      await lookup
      return route.fulfill({ json: { data: { message: root } } })
    }
    if (pathname === messages + '/' + reply.id) return route.fulfill({ json: { data: { message: reply } } })
    if (pathname === messages + '/' + delayed.id) {
      await heldReply
      return route.fulfill({ json: { data: { message: delayed } } })
    }
    return fixtures.respond(route)
  })
  try {
    await page.goto(ADMIN_URL + conversation + '/search')
    const input = page.getByPlaceholder('Search messages in this channel')
    const agenda = page.getByRole('button', { name: /Jakub Rafaj.*Meeting agenda/ })
    const notes = page.getByRole('button', { name: /Jakub Rafaj.*Meeting notes/ })
    const empty = page.getByText('No matches.', { exact: true })
    await input.fill('agenda')
    await agenda.waitFor()
    const request = page.waitForRequest('**' + messages + '/' + root.id)
    const response = page.waitForResponse('**' + messages + '/' + root.id)
    await agenda.click()
    await request
    await input.fill('empty')
    await agenda.waitFor({ state: 'hidden' })
    assert.equal(await empty.isVisible(), false)
    releaseLookup()
    await (await response).finished()
    releaseSearch()
    await empty.waitFor()
    assert.equal(new URL(page.url()).pathname, conversation + '/search')
    await input.fill('notes')
    const retry = page.getByRole('button', { name: 'Retry', exact: true })
    await retry.waitFor()
    assert.equal(await empty.isVisible(), false)
    failSearch = false
    await retry.click()
    await notes.click()
    await page.waitForURL(url => url.pathname === thread + '/replies/' + root.id
      && url.searchParams.get('message') === reply.id)
    await page.locator('[data-message-id="' + reply.id + '"].admin-msg-highlight').waitFor()

    await page.goBack()
    await page.waitForURL(url => url.pathname === conversation + '/search')
    await notes.waitFor()
    assert.equal(await input.inputValue(), 'notes')

    await page.goto(ADMIN_URL + conversation)
    const showSearch = page.getByRole('button', { name: 'Search messages', exact: true })
    await showSearch.click()
    await input.fill('agenda')
    await agenda.click()
    await page.locator('[data-message-id="' + root.id + '"].admin-msg-highlight').waitFor()
    assert.equal(new URL(page.url()).pathname, conversation)
    await showSearch.click()
    await input.fill('notes')
    await notes.click()
    await page.locator('[data-message-id="' + reply.id + '"].admin-msg-highlight').waitFor()
    await page.goBack()
    await page.waitForURL(url => url.pathname === conversation)
    await waitForStackSettled(page)
    await page.locator('[data-message-id="' + root.id + '"]').waitFor()
    await notes.waitFor()
    assert.equal(await input.inputValue(), 'notes')
    assert.equal(await page.locator('.admin-msg-highlight').count(), 0, 'Back must not replay the previous search')

    await page.goto(ADMIN_URL + conversation)
    await showSearch.click()
    await input.fill('recap')
    await input.dispatchEvent('keydown', { key: 'Escape', isComposing: true })
    assert.equal(await input.inputValue(), 'recap', 'Escape during composition keeps the search open')
    const recap = page.getByRole('button', { name: /Jakub Rafaj.*Meeting recap/ })
    const requested = page.waitForRequest('**' + messages + '/' + delayed.id)
    const loaded = page.waitForResponse('**' + messages + '/' + delayed.id)
    await recap.click()
    await requested
    assert.equal(await recap.isDisabled(), true)
    await page.getByRole('tab', { name: 'Files', exact: true }).click()
    await page.waitForURL(url => url.pathname === conversation && url.searchParams.get('tab') === 'files')
    await page.getByRole('button', { name: /Jakub Rafaj.*Meeting recap/, disabled: false }).waitFor()
    releaseReply()
    await (await loaded).finished()
    await waitForStackSettled(page)
    await page.getByText('No files have been sent in this conversation yet.', { exact: true }).waitFor()
    assert.equal(new URL(page.url()).searchParams.get('tab'), 'files')
    assert.equal(await input.inputValue(), 'recap')
    await recap.click()
    await page.waitForURL(url => url.pathname === thread + '/replies/' + root.id
      && url.searchParams.get('message') === delayed.id)
    await page.locator('[data-message-id="' + delayed.id + '"].admin-msg-highlight').waitFor()
  } finally {
    releaseLookup()
    releaseSearch()
    releaseReply()
    await page.close()
  }
}
