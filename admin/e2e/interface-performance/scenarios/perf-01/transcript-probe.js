import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

const selector = '[data-testid="channel-content-scroll"]'

// Preparation only: wait for actual measured placement, not an arbitrary delay.
export const settleTranscript = page => page.evaluate(async selector => {
  const owner = document.querySelector(selector)
  if (!owner) throw new Error('The channel scroll owner is missing')
  let previous = ''; let stable = 0
  for (let frame = 0; frame < 240; frame++) {
    await new Promise(requestAnimationFrame)
    const rows = [...owner.querySelectorAll('[data-message-id]')]
    const state = JSON.stringify([owner.scrollTop, owner.scrollHeight, owner.clientHeight,
      rows.map(row => [row.dataset.messageId, row.getBoundingClientRect().top, row.getBoundingClientRect().height])])
    stable = state === previous ? stable + 1 : 0
    if (stable >= 8) return
    previous = state
  }
  throw new Error('The measured transcript did not settle')
}, selector)

export const transcriptSnapshot = page => page.locator(selector).evaluate(owner => ({
  top: owner.scrollTop, height: owner.scrollHeight, viewportHeight: owner.clientHeight,
  windowed: owner.querySelector('[data-virtual-transcript]')?.getAttribute('data-transcript-windowed') ?? null,
  mountedIds: [...owner.querySelectorAll('[data-message-id]')].map(row => row.dataset.messageId),
}))

export const scrollTranscriptEdge = async (page, edge) => {
  for (let attempt = 0; attempt < 6; attempt++) {
    await page.locator(selector).evaluate((owner, edge) => {
      owner.scrollTop = edge === 'start' ? 0 : owner.scrollHeight
      owner.dispatchEvent(new Event('scroll'))
    }, edge)
    await settleTranscript(page)
    const state = await transcriptSnapshot(page)
    const distance = edge === 'start' ? state.top : state.height - state.top - state.viewportHeight
    if (Math.abs(distance) <= 2) return state
  }
  assert.fail(`The transcript did not reach its ${edge} edge`)
}

// The server returning a page does not prove the client retained its rows.
// Traverse the real scroll owner and validate every actual mounted message.
export const verifyHistoryTraversal = async (page, fixture, orderedIds) => {
  const started = performance.now()
  const seen = new Set()
  const expected = fixture.rows
  const order = orderedIds && new Map(orderedIds.map((id, index) => [id, index]))
  if (order) {
    assert.equal(order.size, orderedIds.length, 'The reference order has no duplicate IDs')
    assert.deepEqual([...order.keys()].sort(), [...expected.keys()].sort(), 'The reference names every expected body')
  }
  let steps = 0
  let maxMountedMessages = 0
  let state = await scrollTranscriptEdge(page, 'start')
  while (steps <= expected.size) {
    const mounted = await page.locator(selector).evaluate(owner => {
      const viewport = owner.getBoundingClientRect()
      return [...owner.querySelectorAll('[data-message-id]')].map(row => {
        const bounds = row.getBoundingClientRect()
        return { id: row.dataset.messageId, top: bounds.top,
          visible: bounds.bottom > viewport.top && bounds.top < viewport.bottom,
          paragraphs: [...row.querySelectorAll('p')].map(node => node.textContent) }
      })
    })
    maxMountedMessages = Math.max(maxMountedMessages, mounted.length)
    assert.equal(new Set(mounted.map(row => row.id)).size, mounted.length, 'Mounted message IDs are unique')
    for (const [index, row] of mounted.entries()) {
      assert.ok(expected.has(row.id), `Unexpected mounted message ${row.id}`)
      assert.ok(row.paragraphs.includes(expected.get(row.id).content), `Exact saved text renders for ${row.id}`)
      if (order && index > 0) {
        assert.ok(order.get(mounted[index - 1].id) < order.get(row.id), 'Each mounted window keeps reference order')
        assert.ok(mounted[index - 1].top < row.top, 'Physical message positions keep reference order')
      }
      if (row.visible) seen.add(row.id)
    }
    const remaining = state.height - state.top - state.viewportHeight
    if (remaining <= 2) break
    await page.locator(selector).evaluate(owner => { owner.scrollTop += Math.max(1, owner.clientHeight * 0.75) })
    await settleTranscript(page)
    state = await transcriptSnapshot(page)
    steps += 1
  }
  assert.ok(state.height - state.top - state.viewportHeight <= 2, 'Traversal reaches the actual history end')
  assert.deepEqual([...seen].sort(), [...expected.keys()].sort(), 'Every logical history message rendered during traversal')
  if (order) assert.deepEqual([...seen], orderedIds, 'Physical traversal visits bodies in the complete reference order')
  const digest = createHash('sha256').update(JSON.stringify([...seen].sort()
    .map(id => [id, expected.get(id).content]))).digest('hex')
  return { logicalMessages: seen.size, exactTextSha256: digest, scrollSteps: steps, maxMountedMessages,
    orderedIdsSha256: order ? createHash('sha256').update(JSON.stringify([...seen])).digest('hex') : null,
    durationMs: performance.now() - started,
    method: 'Actual scroll traversal; every exact saved body intersects the viewport, with all mounted IDs/text checked.' }
}

export const revealHistoryEdge = async (page, id, edge) => {
  await scrollTranscriptEdge(page, edge)
  const row = page.locator(`${selector} [data-message-id="${id}"]`)
  await row.waitFor()
  await row.scrollIntoViewIfNeeded()
  await settleTranscript(page)
  assert.equal(await row.evaluate(node => {
    const owner = node.closest('[data-testid="channel-content-scroll"]').getBoundingClientRect()
    const bounds = node.getBoundingClientRect()
    return bounds.bottom > owner.top && bounds.top < owner.bottom
  }), true, 'The requested history row is physically visible')
  return row
}

export const rememberMountedRows = page => page.locator(selector).evaluate(owner => {
  window.__perfMountedRows = [...owner.querySelectorAll('[data-message-id]')]
    .map(node => ({ id: node.dataset.messageId, node }))
  const before = { mountedIds: window.__perfMountedRows.map(row => row.id), viewportHeight: owner.clientHeight }
  const violations = new Set()
  const check = () => {
    if (owner.clientHeight !== before.viewportHeight) violations.add('viewport changed')
    const current = [...owner.querySelectorAll('[data-message-id]')]
    if (current.length !== before.mountedIds.length
      || current.some((node, index) => node !== window.__perfMountedRows[index]?.node)) violations.add('mounted window changed')
  }
  const mutations = new MutationObserver(check)
  const resize = new ResizeObserver(check)
  mutations.observe(owner, { childList: true, subtree: true })
  resize.observe(owner)
  window.__perfStopMountedRowObservation = () => {
    check(); mutations.disconnect(); resize.disconnect()
    return [...violations]
  }
  return before
})

export const assertMountedRowsUnchanged = async (page, before) => {
  const current = await page.locator(selector).evaluate(owner => ({
    violations: window.__perfStopMountedRowObservation(),
    viewportHeight: owner.clientHeight,
    mountedIds: [...owner.querySelectorAll('[data-message-id]')].map(row => row.dataset.messageId),
    sameNodes: window.__perfMountedRows.every(({ id, node }) => node.isConnected
      && owner.querySelector(`[data-message-id="${id}"]`) === node),
  }))
  assert.deepEqual(current.violations, [], 'No transient viewport/window change occurs inside the stable editor interval')
  assert.equal(current.viewportHeight, before.viewportHeight, 'The editor interval keeps the physical viewport stable')
  assert.deepEqual(current.mountedIds, before.mountedIds, 'The editor interval keeps the same mounted window')
  assert.equal(current.sameNodes, true, 'Already-mounted rows retain their actual DOM nodes')
  return current
}
