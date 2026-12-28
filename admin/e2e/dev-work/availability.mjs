import assert from 'node:assert/strict'

/** Run in Europe/London. At 01:30 BST the next 01:30 is one hour away. */
export const checkPauseDurations = async (page, url) => {
  await page.clock.setFixedTime(new Date('2026-10-25T00:30:00.000Z'))
  await page.goto(url, { timeout: 120_000 })
  const notice = page.getByTestId('dev-machine-paused')
  const writes = []
  for (const [choice, until] of [
    ['For 1 hour', '2026-10-25T01:30:00.000Z'],
    ['Until tomorrow at 08:00', '2026-10-26T08:00:00.000Z'],
    ['Until I resume it', null],
  ]) {
    await page.getByRole('button', { name: 'Pause all work', exact: true }).click()
    await page.getByRole('menuitem', { name: choice, exact: true }).click()
    await notice.waitFor()
    writes.push({ method: 'POST', body: { until } })
    assert.deepEqual(await page.evaluate(() => window.pauseWrites), writes, choice)
    await notice.getByRole('button', { name: 'Resume work' }).click()
    await notice.waitFor({ state: 'detached' })
    writes.push({ method: 'DELETE', body: null })
    assert.deepEqual(await page.evaluate(() => window.pauseWrites), writes)
  }
}

export const checkAvailability = async (page, url) => {
  const panel = page.getByTestId('dev-machine-availability')
  const builds = panel.getByRole('switch', { name: 'Builds may run on this machine' })
  const limit = panel.getByRole('spinbutton', { name: 'Sessions at once' })
  const monday = panel.getByLabel('Monday until')
  const hoursError = panel.getByRole('alert').filter({ hasText: 'end must be after its start' })
  const writes = () => page.evaluate(() => window.settingsWrites)
  const saved = panel.getByRole('status').filter({ hasText: 'Saved' })
  const enableBuilds = { builds: { enabled: true, hours: null } }
  const main = page.locator('main')
  const availability = main.getByRole('tab', { name: 'Availability', selected: true })
    .or(main.getByRole('button').filter({ hasText: 'Availability' }))
  const retryRead = main.getByRole('button', { name: 'Retry', exact: true })
  const expectReadFailure = async () => {
    await main.getByText('The machines could not be loaded.').waitFor()
    await availability.waitFor()
    await retryRead.waitFor()
    assert.equal(await main.getByTestId('computers-dashboard').count(), 0)
    assert.equal(await panel.count(), 0)
    assert.equal(await main.getByRole('button', { name: 'Pause all work' }).count(), 0)
  }

  await page.goto(url + '&machines=retry', { timeout: 120_000 })
  await expectReadFailure()
  await retryRead.click()
  await builds.waitFor()
  assert.equal(await builds.isEnabled(), true)
  assert.deepEqual(await writes(), [])

  await page.goto(url + '&machines=missing')
  await main.getByText('This computer is not available.', { exact: true }).waitFor()
  await availability.waitFor()
  assert.equal(await main.getByTestId('computers-dashboard').count(), 0)
  assert.equal(await retryRead.count(), 0)

  await page.goto(url + '&machines=stale')
  await builds.click()
  await expectReadFailure()
  await retryRead.click()
  await builds.waitFor()
  assert.equal(await builds.isDisabled(), true)
  assert.equal(await builds.getAttribute('aria-checked'), 'true')
  assert.equal(await limit.isDisabled(), true)
  assert.deepEqual(await writes(), [enableBuilds])

  // A successful refresh can also retire edit access, without an intervening error.
  await page.goto(url + '&machines=readonly')
  await limit.fill('65')
  await monday.fill('07:00')
  await hoursError.waitFor()
  await builds.click()
  await panel.getByText('Only the person who connected this computer, or someone who manages it, can change these.',
    { exact: true }).waitFor()
  assert.equal(await builds.isDisabled(), true)
  assert.equal(await builds.getAttribute('aria-checked'), 'true')
  assert.equal(await limit.isDisabled(), true)
  assert.equal(await limit.inputValue(), '2')
  assert.equal(await monday.isDisabled(), true)
  assert.equal(await monday.inputValue(), '18:00')
  assert.equal(await panel.getByRole('alert').count(), 0)
  assert.deepEqual(await writes(), [enableBuilds])

  // Turning sessions off must be possible even with a half-edited schedule.
  await page.goto(url)
  const sessions = panel.getByRole('switch', { name: 'Agents may work on tickets here', exact: true })
  await monday.fill('07:00')
  await hoursError.waitFor()
  await sessions.click()
  await saved.waitFor()
  assert.equal(await sessions.getAttribute('aria-checked'), 'false')
  const day = { start: '08:00', end: '18:00' }
  const days = { mon: day, tue: day, wed: day, thu: day, fri: day, sat: null, sun: null }
  const hours = { mode: 'outside', hours: { timeZone: 'Europe/Prague', days } }
  const disabled = { sessions: { enabled: false, hours } }
  assert.deepEqual(await writes(), [disabled])
  await sessions.click()
  await page.waitForFunction(() => window.settingsWrites.length === 2)
  await saved.waitFor()
  assert.equal(await monday.inputValue(), '18:00')
  assert.deepEqual(await writes(), [disabled, { sessions: { enabled: true, hours } }])

  await page.goto(url + '&settings=hold', { timeout: 120_000 })
  await panel.waitFor({ timeout: 90_000 })
  for (const value of ['', '1.5', '65']) {
    await limit.fill(value)
    await limit.press('Tab')
    const error = panel.getByRole('alert')
    await error.waitFor()
    assert.equal(await error.innerText(), 'Enter a whole number from 1 to 64.')
    assert.equal(await limit.getAttribute('aria-invalid'), 'true')
    assert.equal(await limit.getAttribute('aria-describedby'), await error.getAttribute('id'))
  }
  assert.deepEqual(await writes(), [])

  // A switch saves independently. A second change queues behind the first one.
  await builds.click()
  await page.waitForFunction(() => window.settingsWrites.length === 1)
  assert.equal(await limit.inputValue(), '65')
  await limit.fill('3')
  await limit.press('Enter')
  await panel.getByRole('alert').waitFor({ state: 'detached' })
  assert.deepEqual(await writes(), [enableBuilds])
  await page.evaluate(() => window.dispatchEvent(new Event('resume-save')))
  await page.waitForFunction(() => window.settingsWrites.length === 2)
  await saved.waitFor()
  assert.deepEqual(await writes(), [enableBuilds, { maxSessions: 3 }])
  assert.equal(await limit.inputValue(), '3')
  assert.equal(await builds.getAttribute('aria-checked'), 'true')

  // An incomplete schedule stays on screen across a refused save and retry.
  await page.goto(url + '&settings=refuse')
  await monday.fill('07:00')
  await hoursError.waitFor()
  await builds.click()
  const retry = panel.getByRole('button', { name: 'Retry' })
  await retry.waitFor()
  assert.equal(await builds.getAttribute('aria-checked'), 'false')
  assert.equal(await monday.inputValue(), '07:00')
  await retry.click()
  await saved.waitFor()
  assert.equal(await builds.getAttribute('aria-checked'), 'true')
  assert.deepEqual(await writes(), [enableBuilds, enableBuilds])
  await monday.fill('19:00')
  await hoursError.waitFor({ state: 'detached' })
  await page.waitForFunction(() => window.settingsWrites.length === 3)
  const last = (await writes())[2]
  assert.deepEqual(Object.keys(last), ['sessions'])
  assert.equal(last.sessions.hours.hours.days.mon.end, '19:00')
}
