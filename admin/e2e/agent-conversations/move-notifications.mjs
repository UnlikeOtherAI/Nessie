import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'

// Listen before navigation so even an event delivered before the HTTP response is observed.
export const moveHistory = (page) => {
  const cards = new Map()
  const received = new EventEmitter()
  const listen = socket => {
    if (new URL(socket.url()).pathname !== '/api/v1/messaging/activity') return
    socket.on('framereceived', ({ payload }) => {
      if (typeof payload !== 'string') return
      const frame = JSON.parse(payload)
      if (frame.event !== 'message.new') return
      cards.set(frame.data.threadId, frame.data.silent)
      received.emit(frame.data.threadId)
    })
  }
  page.on('websocket', listen)
  return {
    async expectCard(threadId) {
      assert.ok(threadId)
      if (!cards.has(threadId)) await once(received, threadId, { signal: AbortSignal.timeout(30_000) })
      assert.equal(cards.get(threadId), true, 'the destination history message was delivered quietly')
    },
    close: () => page.off('websocket', listen),
  }
}

// Catch even a transient banner that clears before the screenshot or the next navigation.
export const watchMoveNotifications = (page) => page.evaluateHandle(() => {
  const seen = new Set()
  const observer = new MutationObserver(() => {
    for (const toast of document.querySelectorAll('.notification-toast')) seen.add(toast.textContent)
  })
  observer.observe(document.body, { childList: true, subtree: true })
  return () => {
    observer.disconnect()
    return [...seen]
  }
})

export const expectQuietMove = async (watch, history, threadId) => {
  await history.expectCard(threadId)
  const banners = await watch.evaluate(async (finish) => {
    // The default mutation toast is deferred by a tick and painted after stack settlement.
    await new Promise((resolve) => setTimeout(resolve, 0))
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    return finish()
  })
  await watch.dispose()
  assert.deepEqual(banners, [], 'the history card and inline move result do not create extra banners')
}
