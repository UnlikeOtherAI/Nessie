import assert from 'node:assert/strict'

/** Stop after page_screenshot returns but before its chat preview can publish. */
export async function verifyScreenshotStopCancellation({ frame, send, requests, queue }) {
  await frame.evaluate(() => {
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
  let unexpectedRound = false
  const unexpectedAnswer = () => { unexpectedRound = true; return { reply: 'Unexpected post-stop round.' } }
  try {
    await send('Stop while the screenshot result settles.', [
      { reply: '', action: { name: 'page_screenshot', arguments: {} } },
      unexpectedAnswer,
    ])
    await frame.waitForFunction(() => window.__siteAgentPauseHold?.held === true)
    assert.equal(await frame.getByTestId('site-agent-screenshot').count(), 0)
    await frame.getByRole('button', { name: 'Stop', exact: true }).click()
    await frame.getByRole('button', { name: 'Send', exact: true }).waitFor({ state: 'visible' })
    await frame.evaluate(() => {
      const hold = window.__siteAgentPauseHold
      hold?.release?.()
      if (hold) window.setTimeout = hold.original
      delete window.__siteAgentPauseHold
    })
    await new Promise((resolve) => setTimeout(resolve, 500))
    assert.equal(requests.length - first, 1, 'stopping during settle prevents another model round')
    assert.equal(unexpectedRound, false)
    const unexpectedIndex = queue.indexOf(unexpectedAnswer)
    if (unexpectedIndex >= 0) queue.splice(unexpectedIndex, 1)
    assert.equal(await frame.getByTestId('site-agent-screenshot').count(), 0,
      'a stopped post-capture action cannot restore its cleared preview')
    const nextGoal = 'What page is open now?'
    await send(nextGoal, [(input) => {
      assert.deepEqual(input.messages, [{ role: 'user', content: nextGoal }],
        'stopping must retire the unfinished task before a new request')
      return { reply: 'I can inspect the current page.', turnState: 'complete' }
    }])
    await frame.getByText('I can inspect the current page.', { exact: true }).waitFor()
  } finally {
    const unexpectedIndex = queue.indexOf(unexpectedAnswer)
    if (unexpectedIndex >= 0) queue.splice(unexpectedIndex, 1)
    await frame.evaluate(() => {
      const hold = window.__siteAgentPauseHold
      hold?.release?.()
      if (hold) window.setTimeout = hold.original
      delete window.__siteAgentPauseHold
    })
  }
}
