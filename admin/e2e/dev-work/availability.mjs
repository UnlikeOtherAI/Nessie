import assert from 'node:assert/strict'

export const checkAvailability = async (page, url) => {
  const panel = page.getByTestId('dev-machine-availability')
  const builds = panel.getByRole('switch', { name: 'Builds may run on this machine' })
  const limit = panel.getByRole('spinbutton', { name: 'Sessions at once' })
  const writes = () => page.evaluate(() => window.settingsWrites)
  const saved = panel.getByRole('status').filter({ hasText: 'Saved' })
  const enableBuilds = { builds: { enabled: true, hours: null } }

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
  const monday = panel.getByLabel('Monday until')
  await monday.fill('07:00')
  const hoursError = panel.getByRole('alert').filter({ hasText: 'end must be after its start' })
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
