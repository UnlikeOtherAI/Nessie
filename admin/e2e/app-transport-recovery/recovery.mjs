import assert from 'node:assert/strict'

const writes = (page) => page.evaluate(() => window.__appTransportFixture.calls
  .filter(call => call.path.endsWith('/transport')).map(call => call.body))
const reads = (page) => page.evaluate(() => window.__appTransportFixture.calls
  .filter(call => call.body === null).length)

/** Run in a fresh tab. Only the in-memory fixture handles catalogue requests. */
export async function verifyTransportRecovery(page, origin) {
  const open = (query) => page.goto(`${origin}/e2e/app-transport-recovery/index.html?${query}`)
  const method = page.getByLabel('Connection method')
  const retry = page.getByRole('button', { name: 'Retry', exact: true })
  const saved = page.getByRole('status').filter({ hasText: 'Saved' })
  const refused = page.getByRole('alert').filter({ hasText: 'Could not save the connection method.' })
  const http = { transport: 'http' }
  const sse = { transport: 'sse' }

  for (const fail of ['read', 'refresh']) {
    await open(`fail=${fail}`)
    if (fail === 'refresh') await method.selectOption('http')
    await page.getByText('Could not load this connection.').waitFor()
    assert.equal(await method.count(), 0)
    assert.equal(await page.getByTestId('app-transport-address').count(), 0)
    await retry.click()
    assert.equal(await method.inputValue(), fail === 'read' ? 'sse' : 'http')
    assert.equal(await reads(page), fail === 'read' ? 2 : 3)
    assert.deepEqual(await writes(page), fail === 'read' ? [] : [http])
  }

  await open('fail=save')
  await method.selectOption('http')
  await refused.waitFor()
  assert.equal(await method.inputValue(), 'sse')
  await page.evaluate(() => window.__appTransportFixture.holdNotifications())
  await retry.click()
  await saved.waitFor()
  assert.equal(await method.inputValue(), 'http')
  await page.evaluate(() => window.__appTransportFixture.releaseNotifications())
  assert.equal(await method.inputValue(), 'http')
  assert.deepEqual(await writes(page), [http, http])

  for (const reverseFails of [false, true]) {
    await open(reverseFails ? 'hold=1&fail=reverse' : 'hold=1')
    await method.selectOption('http')
    await page.getByRole('status').filter({ hasText: 'Saving' }).waitFor()
    await method.selectOption('sse')
    assert.equal(await method.inputValue(), 'sse')
    assert.deepEqual(await writes(page), [http])
    await page.evaluate(() => window.__appTransportFixture.releaseWrite())
    await page.waitForFunction(() => window.__appTransportFixture.refreshHeld())
    // Keep the first GET after the write pending until rollback is visible.
    if (reverseFails) {
      await refused.waitFor()
      assert.equal(await method.inputValue(), 'http')
      assert.deepEqual(await writes(page), [http, sse])
      await retry.click()
    }
    await saved.waitFor()
    assert.deepEqual(await writes(page), reverseFails ? [http, sse, sse] : [http, sse])
    await page.evaluate(() => window.__appTransportFixture.releaseRead())
    await page.waitForFunction(() => window.__appTransportFixture.saved() === 'sse')
    assert.equal(await method.inputValue(), 'sse')
    const cached = await page.evaluate(() => window.__appTransportFixture.cached())
    assert.doesNotMatch(JSON.stringify(cached), /headers|Authorization/)
    await page.reload()
    assert.equal(await method.inputValue(), 'sse')
  }
}
