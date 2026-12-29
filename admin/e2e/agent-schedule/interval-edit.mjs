import assert from 'node:assert/strict'

/** The change from 30 to 100 minutes is waiting for its reply when the description is committed. */
export const checkIntervalClock = async page => {
  const first = page.locator('#trigger-interval-start')
  const description = page.locator('#trigger-description')
  const writes = () => page.evaluate(() => window.__agentScheduleFixture.posted.map(entry => entry.body))
  const waitForWrites = count => page.waitForFunction(
    total => window.__agentScheduleFixture.posted.length >= total, count)
  assert.equal(await first.inputValue(), '2026-11-10T11:00')
  await description.fill('Keep the new time')
  await description.blur()
  assert.equal((await writes()).length, 1)
  await page.evaluate(() => window.__agentScheduleFixture.releaseInterval())
  await waitForWrites(2)
  await page.waitForFunction(() => document.querySelector('#trigger-interval-start').value === '2026-11-10T12:10')
  const queued = await writes()
  assert.deepEqual(queued.map(body => body.nextRunAt), [undefined, undefined])
  assert.equal(queued[1].description, 'Keep the new time')
  assert.equal(queued[1].config.interval_minutes, undefined)

  // The old displayed time is still a legitimate explicit choice.
  await first.fill('2026-11-10T11:00')
  await first.blur()
  await waitForWrites(3)
  await description.fill('Keep the chosen time')
  await description.blur()
  await waitForWrites(4)
  assert.deepEqual((await writes()).map(body => body.nextRunAt),
    [undefined, undefined, '2026-11-10T11:00:00.000Z', undefined])
}
