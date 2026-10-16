import assert from 'node:assert/strict'
import { WsEventSchema } from '@nessie/schemas'
import { channels, ids, installIdleActivitySocket, uid } from '../perf-00/baseline-fixture.mjs'
import { prepareTypingFixture } from '../perf-01/typing.mjs'

export const threadId = channels[0].defaultThreadId
export const targetId = uid(10_001)
const at = '2026-10-16T12:00:00.000Z'
export const targetRow = (page) => page.locator(`#msg-${targetId}`)
export const pathOf = (request) => new URL(request.url()).pathname
export const canonicalRead = (page) => page.waitForResponse((response) => response.request().method() === 'GET'
  && pathOf(response.request()) === `/api/threads/${threadId}/messages/${targetId}`)

// One controlled message transport and row doorway for both the incremental
// lifecycle probe and the baseline-compatible supported-mutation comparison.
export const prepareMessageFixture = async (input, pages) => {
  const sockets = new Set()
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
  // The admitted history fixture owns history only. Its real existing detail
  // doorway returns one record, never a page disguised as a detail response.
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

export const reveal = async (page) => {
  const row = targetRow(page)
  await row.scrollIntoViewIfNeeded()
  if (page.viewportSize().width < 640) {
    // A reaction can occupy the row's centre. The idle timer can also change
    // open state between a read and a tap: observe after each real gesture
    // instead of assuming that two toggles necessarily leave the strip open.
    const padding = { position: { x: 4, y: 4 } }
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await row.tap(padding)
      await page.evaluate(() => new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve))))
      const state = await row.evaluate((element) => ({
        open: element.getAttribute('data-actions-open'), fading: element.getAttribute('data-actions-fading'),
      }))
      console.log(`perf-08 touch reveal ${attempt + 1}: ${JSON.stringify(state)}`)
      if (state.open === 'true' && state.fading !== 'true'
        && await row.locator('.admin-msg-actions').isVisible()) return
    }
    assert.fail('The message action strip did not remain visible after three real touch gestures')
  } else await row.hover()
}
