import assert from 'node:assert/strict'
import { WsEventSchema } from '@nessie/schemas'
import { channels, ids, installIdleActivitySocket, uid } from '../perf-00/baseline-fixture.mjs'
import { prepareTypingFixture } from '../perf-01/typing.mjs'
import { revealHistoryEdge, scrollTranscriptEdge, settleTranscript,
  verifyHistoryTraversal } from '../perf-01/transcript-probe.js'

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
  fixture.originalOrder = Object.freeze(Array.from({ length: pages * 50 }, (_, index) => uid(10_001 + index)))
  assert.deepEqual([...fixture.rows.keys()].sort(), [...fixture.originalOrder].sort())
  fixture.committedDeletes = new Map()
  fixture.historyChecks = []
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
      fixture.committedDeletes.set(previous.id, previous.content)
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
  const row = await revealHistoryEdge(page, targetId, 'start')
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

// The fixture's original chronological IDs are the reference, not the current
// mounted window. Only this scenario's committed DELETE may remove a body.
export const verifyMessageHistory = async (page, fixture, stage, deleted = false) => {
  const removedIds = deleted ? [targetId] : []
  assert.deepEqual([...fixture.committedDeletes.keys()], removedIds, `${stage}: only the intended DELETE is excluded`)
  for (const id of fixture.originalOrder) {
    assert.equal(Boolean(fixture.rows.get(id)?.deletedAt), removedIds.includes(id), `${stage}: deletion reference ${id}`)
  }
  const orderedIds = fixture.originalOrder.filter(id => !removedIds.includes(id))
  const rows = new Map(orderedIds.map(id => [id, fixture.rows.get(id)]))
  const readsBeforeTraversal = fixture.pageReads.length
  const coverage = await verifyHistoryTraversal(page, { rows }, orderedIds)
  const latest = await revealHistoryEdge(page, orderedIds.at(-1), 'end')
  assert.equal(await latest.getAttribute('data-message-id'), fixture.originalOrder.at(-1), 'The latest loaded row remains last')
  await revealHistoryEdge(page, orderedIds[0], 'start')
  let tombstone = null
  if (deleted) {
    await scrollTranscriptEdge(page, 'start')
    await page.getByText('Message has been deleted', { exact: true }).waitFor()
    assert.equal(await targetRow(page).count(), 0, 'The deleted body has no actionable message row')
    const deletedBodies = ['Performance history message 1', fixture.committedDeletes.get(targetId),
      ...fixture.updates.map(update => update.content)]
    for (const body of deletedBodies) {
      assert.ok(typeof body === 'string' && body.length > 0)
      assert.equal(await page.getByText(body, { exact: true }).count(), 0, 'Deleted body versions are absent')
    }
    tombstone = await page.getByTestId('channel-content-scroll').evaluate((owner, followingId) => {
      const deleted = owner.querySelectorAll('.admin-deleted-bubble')
      const following = owner.querySelector(`[data-message-id="${followingId}"]`)
      return { count: deleted.length, precedesFollowing: Boolean(deleted.length === 1 && following
        && (deleted[0].compareDocumentPosition(following) & Node.DOCUMENT_POSITION_FOLLOWING)
        && deleted[0].getBoundingClientRect().bottom <= following.getBoundingClientRect().top) }
    }, orderedIds[0])
    assert.deepEqual(tombstone, { count: 1, precedesFollowing: true }, 'One tombstone keeps the deleted oldest position')
  }
  await settleTranscript(page)
  assert.equal(fixture.pageReads.length, readsBeforeTraversal, `${stage}: traversal/reveal uses only retained client pages`)
  const returnedPageCursors = [...fixture.loadedPages].sort((left, right) => left - right)
  assert.deepEqual(returnedPageCursors, Array.from({ length: fixture.historyPages }, (_, index) => index))
  const check = { stage, ...coverage, oldestId: orderedIds[0], latestId: orderedIds.at(-1),
    excludedDeletedBodyIds: removedIds, returnedPageCursors, additionalReadsDuringTraversal: 0, tombstone }
  fixture.historyChecks.push(check)
  return check
}
