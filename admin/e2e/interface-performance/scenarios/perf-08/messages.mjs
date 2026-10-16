import assert from 'node:assert/strict'
import { WsEventSchema } from '@nessie/schemas'
import { channels, ids, installIdleActivitySocket, uid } from '../perf-00/baseline-fixture.mjs'
import { prepareTypingFixture } from '../perf-01/typing.mjs'

const threadId = channels[0].defaultThreadId
const targetId = uid(10_001)
const at = '2026-10-16T12:00:00.000Z'
const targetRow = (page) => page.locator(`#msg-${targetId}`)
const pathOf = (request) => new URL(request.url()).pathname
const canonicalRead = (page) => page.waitForResponse((response) => response.request().method() === 'GET'
  && pathOf(response.request()) === `/api/threads/${threadId}/messages/${targetId}`)
const prepare = async (input, pages) => {
  const sockets = new Set()
  // Page routing wins over the baseline context route while reusing the same
  // admitted handshake/ping owner. Deliver an actual routed wire frame.
  await installIdleActivitySocket(input.page, (socket) => {
    sockets.add(socket)
    socket.onClose(() => sockets.delete(socket))
  })
  const fixture = await prepareTypingFixture(input, pages)
  fixture.emit = (frame) => {
    assert.ok(sockets.size > 0, 'the actual activity socket is attached')
    for (const socket of sockets) socket.send(JSON.stringify(WsEventSchema.parse(frame)))
  }
  fixture.historyPages = pages
  fixture.calls = []
  input.page.on('request', (request) => {
    if (pathOf(request).startsWith(`/api/threads/${threadId}/messages`)) {
      fixture.calls.push({ method: request.method(), path: pathOf(request) })
    }
  })
  // The admitted shared fixture's history route owns history only. Model the
  // real existing detail door explicitly rather than fulfilling it with a page.
  await input.context.route(new RegExp(`/api/threads/${threadId}/messages/[0-9a-f-]{36}(?:/reactions)?$`), async (route) => {
    const request = route.request()
    const parts = pathOf(request).split('/')
    const previous = fixture.rows.get(parts[5])
    if (!previous) return route.fulfill({ status: 404, json: { error: { code: 'MESSAGE_NOT_FOUND', message: 'Message not found' } } })
    if (request.method() === 'GET') return route.fulfill({ json: { data: { message: previous, viewerFollowing: false } } })
    if (request.method() === 'DELETE') {
      const next = { ...previous, content: '', deletedAt: at }
      fixture.rows.set(previous.id, next)
      return route.fulfill({ json: { data: next } })
    }
    if (request.method() === 'POST' && parts[6] === 'reactions') {
      const { emoji } = request.postDataJSON()
      const reactions = previous.reactions.length ? [] : [{ id: uid(40_001), messageId: previous.id,
        userId: ids.user, emoji, createdAt: at }]
      fixture.rows.set(previous.id, { ...previous, reactions })
      return route.fulfill({ json: { data: { ok: true } } })
    }
    return route.fallback()
  })
  return fixture
}

const assertCalls = (fixture, reads, action) => {
  const history = fixture.calls.filter((call) => call.method === 'GET' && call.path === `/api/threads/${threadId}/messages`)
  const detail = fixture.calls.filter((call) => call.method === 'GET' && call.path === `/api/threads/${threadId}/messages/${targetId}`)
  assert.equal(history.length, 0, `${action}: loaded pages are not re-read`)
  assert.equal(detail.length, reads, `${action}: each committed change reads its one entitled row`)
}
const reveal = async (page) => {
  await targetRow(page).scrollIntoViewIfNeeded()
  if (page.viewportSize().width < 640) {
    if (await targetRow(page).getAttribute('data-actions-open') !== 'true') await targetRow(page).tap()
  } else await targetRow(page).hover()
}

export const scenarios = [1, 5, 20].map((pages) => ({
  id: `perf-08-message-updates-${pages}-pages`, ticket: 'PERF-08', fixtureMode: 'mock-http',
  description: `Older-row edit, reaction, lifecycle event and delete with ${pages} loaded history pages`,
  samples: 1, warmups: 0, prepare: (input) => prepare(input, pages),
  run: async ({ page, fixture }) => {
    await reveal(page)
    await targetRow(page).getByRole('button', { name: 'Edit message', exact: true }).click()
    await targetRow(page).getByRole('textbox', { name: 'Edit message Markdown', exact: true }).fill('Exactly edited old message')
    const edited = canonicalRead(page)
    await targetRow(page).getByRole('button', { name: 'Save', exact: true }).click()
    assert.equal((await edited).status(), 200)
    await targetRow(page).getByRole('textbox', { name: 'Edit message Markdown', exact: true }).waitFor({ state: 'hidden' })
    await targetRow(page).getByText('Exactly edited old message', { exact: true }).waitFor()
    assertCalls(fixture, 1, 'edit')
    assert.equal(await page.locator('[data-message-id]').count(), pages * 50)
    await reveal(page)
    await targetRow(page).getByRole('button', { name: 'Add emoji reaction', exact: true }).click()
    await page.getByPlaceholder('Search emojis', { exact: true }).fill('thumbs up')
    const reacted = canonicalRead(page)
    await page.locator('button[data-unified="1f44d"]').click()
    assert.equal((await reacted).status(), 200)
    await targetRow(page).getByRole('button', { name: 'Remove 👍 reaction', exact: true }).waitFor()
    assertCalls(fixture, 2, 'reaction')
    const current = fixture.rows.get(targetId)
    fixture.rows.set(targetId, { ...current, content: 'Committed external edit', editedAt: at })
    const announced = canonicalRead(page)
    fixture.emit({ type: 'event', event: 'message.updated', ts: at,
      data: { messageId: targetId, threadId, editedAt: at } })
    assert.equal((await announced).status(), 200)
    await targetRow(page).getByText('Committed external edit', { exact: true }).waitFor()
    assertCalls(fixture, 3, 'lifecycle event')
    assert.equal(await page.locator(`[data-message-id="${targetId}"]`).count(), 1)
    await reveal(page)
    await targetRow(page).getByRole('button', { name: 'Delete message', exact: true }).click()
    const confirmation = page.getByRole('dialog')
    await confirmation.waitFor({ state: 'visible' })
    const removed = canonicalRead(page)
    await confirmation.getByRole('button', { name: 'Delete', exact: true }).click()
    assert.equal((await removed).status(), 200)
    await page.getByText('Message has been deleted', { exact: true }).waitFor()
    assertCalls(fixture, 4, 'delete')
    // The existing feed renders an older deletion as a small tombstone without
    // an actionable row id/avatar. Other loaded rows retain their positions.
    assert.equal(await page.locator('[data-message-id]').count(), pages * 50 - 1)
    assert.equal(await targetRow(page).count(), 0)
    await page.getByText('Performance history message 2', { exact: true }).waitFor({ state: 'attached' })
    const storage = await page.evaluate(() => ({
      local: Object.values(localStorage), session: Object.values(sessionStorage),
    }))
    assert.equal(JSON.stringify(storage).includes('Committed external edit'), false)
    assert.equal(JSON.stringify(storage).includes('Performance history message'), false)
  },
  finalize: ({ fixture, result }) => {
    result.incrementalMessages = { loadedPages: pages, messages: pages * 50,
      historyReadsAfterInitialLoad: fixture.calls.filter((call) => call.method === 'GET'
        && call.path === `/api/threads/${threadId}/messages`).length,
      messageReadsAfterInitialLoad: fixture.calls.filter((call) => call.method === 'GET'
        && call.path === `/api/threads/${threadId}/messages/${targetId}`).length,
      method: 'Actual channel/composer/row and lifecycle consumer; controlled HTTP counts, no database or latency claim.' }
  },
}))
