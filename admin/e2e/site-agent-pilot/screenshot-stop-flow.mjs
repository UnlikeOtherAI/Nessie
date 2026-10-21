import assert from 'node:assert/strict'

/** Stop after page_screenshot returns but before its chat preview can publish. */
export async function verifyScreenshotStopCancellation({ page, frame, send, requests }) {
  await page.evaluate(() => {
    const original = window.setTimeout
    const hold = { count: 0, held: false, release: undefined, original }
    window.__siteAgentPauseHold = hold
    window.setTimeout = function (callback, delay, ...args) {
      if (delay === 350 && ++hold.count === 1) {
        hold.held = true
        hold.release = () => { hold.held = false; callback(...args) }
        return 0
      }
      return original.call(window, callback, delay, ...args)
    }
  })
  const first = requests.length
  try {
    await send('Stop while the screenshot result settles.', [
      { reply: '', action: { name: 'page_screenshot', arguments: {} } },
    ])
    await page.waitForFunction(() => window.__siteAgentPauseHold?.held === true)
    assert.equal(await frame.getByTestId('site-agent-screenshot').count(), 0)
    await frame.getByRole('button', { name: 'Stop', exact: true }).click()
    await frame.getByRole('button', { name: 'Send', exact: true }).waitFor({ state: 'visible' })
    await page.evaluate(() => {
      const hold = window.__siteAgentPauseHold
      hold?.release?.()
      if (hold) window.setTimeout = hold.original
      delete window.__siteAgentPauseHold
    })
    await page.waitForTimeout(50)
    assert.equal(requests.length - first, 1, 'stopping during settle prevents another model round')
    assert.equal(await frame.getByTestId('site-agent-screenshot').count(), 0,
      'a stopped post-capture action cannot restore its cleared preview')
  } finally {
    await page.evaluate(() => {
      const hold = window.__siteAgentPauseHold
      hold?.release?.()
      if (hold) window.setTimeout = hold.original
      delete window.__siteAgentPauseHold
    })
  }
}
