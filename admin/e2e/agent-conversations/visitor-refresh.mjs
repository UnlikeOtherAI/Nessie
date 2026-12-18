import assert from 'node:assert/strict'

// Reading the first work event invalidates the withheld conversation record.
// Hold the real requests on either side of that invalidation to catch a remount
// even when the server answers fast enough to hide it between assertions.
export async function openVisitorThread(page, threadId, open) {
  const read = `**/api/v1/messaging/threads/${threadId}/read`
  const record = `**/api/v1/agents/threads/${threadId}/conversation`
  const receipt = Promise.withResolvers()
  const refresh = Promise.withResolvers()
  const waitForReceipt = async (route) => {
    if (route.request().method() === 'POST') await receipt.promise
    await route.continue()
  }
  const waitForRefresh = async (route) => {
    await refresh.promise
    await route.continue()
  }
  await page.route(read, waitForReceipt)
  try {
    const events = page.locator('[data-testid="ticket-work-event-row"]:visible')
    await Promise.all([page.waitForRequest(read, { timeout: 60_000 }), open()])
    const original = await events.nth(2).elementHandle({ timeout: 60_000 })
    await page.route(record, waitForRefresh)
    const pending = page.waitForRequest(record, { timeout: 60_000 })
    receipt.resolve()
    await pending
    // Let the pending query state reach React and paint before testing identity.
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
    assert.equal(await original.isVisible(), true, 'the same work event stays mounted during a withheld refresh')
    assert.equal(await page.getByTestId('work-thread-read-only').isVisible(), true)
    assert.equal(await page.locator('form.admin-compose:visible').count(), 0)
    const response = page.waitForResponse(record, { timeout: 60_000 })
    refresh.resolve()
    assert.equal((await response).status(), 404)
    assert.equal(await original.isVisible(), true, 'the withheld record does not replace the transcript')
  } finally {
    receipt.resolve()
    refresh.resolve()
    await page.unroute(read, waitForReceipt)
    await page.unroute(record, waitForRefresh)
  }
}
