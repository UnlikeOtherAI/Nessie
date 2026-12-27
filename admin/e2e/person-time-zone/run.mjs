import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

// A person's time zone through the real controls (docs/standards/person-settings.md
// → "Time zone"), headless, on a device in Prague: the admin keeps the zone
// without asking, Settings › Profile changes it, the Calendar's hours use it
// and Admin › Organisation sets the defaults. Local only, never CI.
const output = process.env.TIME_ZONE_SCREENSHOTS
assert(output && path.isAbsolute(output), 'Set TIME_ZONE_SCREENSHOTS to an external absolute directory')
assert(!path.resolve(output).startsWith(path.resolve(import.meta.dirname, '../../..') + path.sep))
assert(process.env.NAV_E2E_HEADED !== '1', 'Time zone verification runs headless')
await mkdir(output, { recursive: true })
process.env.NESSIE_UI_CATALOG_E2E_FIXTURE = '1'
const server = await startAdmin({ reuseExisting: false })
let browser
const errors = []
const writesOf = (page) => page.evaluate(() => window.timeZoneFixture.writes)
const open = async (width, surface, state, refuse = '') => {
  const context = await browser.newContext({ viewport: { width, height: 1000 }, reducedMotion: 'reduce',
    timezoneId: 'Europe/Prague', locale: 'en-GB' })
  const page = await context.newPage()
  page.setDefaultNavigationTimeout(120_000)
  page.setDefaultTimeout(15_000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/api/**', (route) => route.fulfill({ status: 404, body: '{}' }))
  const query = new URLSearchParams({ surface, state, refuse })
  await page.goto(`${ADMIN_URL}/e2e/person-time-zone/index.html?${query}`)
  return { context, page }
}
const noOverflow = async (page) =>
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No horizontal overflow')
try {
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    // No zone of their own: this device's is saved for them, following the device, and nothing is said.
    let { context, page } = await open(width, 'profile', 'none')
    const zone = page.getByRole('combobox', { name: 'Time zone', exact: true })
    await page.waitForFunction(() => window.timeZoneFixture?.writes.length === 1)
    assert.deepEqual((await writesOf(page))[0], { key: 'clock.timeZone',
      body: { scope: 'user', locked: false, value: { timeZone: 'Europe/Prague', followsDevice: true } } })
    await page.getByText('It follows this device.').waitFor()
    assert.equal(await zone.inputValue(), '__device__')
    assert.equal(await page.getByRole('alert').count(), 0)
    await noOverflow(page)
    await page.screenshot({ path: path.join(output, `profile-automatic-${width}.png`), fullPage: true })

    // Choosing a zone keeps it, wherever the device is; the line says where the device is.
    await zone.selectOption('Asia/Tokyo')
    await page.waitForFunction(() => window.timeZoneFixture?.writes.length === 2)
    assert.deepEqual((await writesOf(page))[1].body.value, { timeZone: 'Asia/Tokyo' })
    await page.getByText('This device is set to Europe/Prague.').waitFor()
    assert.equal(await zone.inputValue(), 'Asia/Tokyo')
    await page.screenshot({ path: path.join(output, `profile-chosen-${width}.png`), fullPage: true })
    // Automatic again follows the device.
    await zone.selectOption('__device__')
    await page.waitForFunction(() => window.timeZoneFixture?.writes.length === 3)
    assert.deepEqual((await writesOf(page))[2].body.value, { timeZone: 'Europe/Prague', followsDevice: true })
    await context.close()

    // A zone the person chose is never changed by the device.
    ;({ context, page } = await open(width, 'profile', 'chosen'))
    await page.getByRole('combobox', { name: 'Time zone', exact: true }).waitFor()
    await page.getByText('This device is set to Europe/Prague.').waitFor()
    assert.equal(await page.getByRole('combobox', { name: 'Time zone', exact: true }).inputValue(), 'America/New_York')
    assert.equal((await writesOf(page)).length, 0)
    await context.close()

    // The Calendar's hours are in the same zone; choosing one there is choosing the person's zone.
    ;({ context, page } = await open(width, 'calendar', 'chosen'))
    const hoursZone = page.getByRole('combobox', { name: 'Your time zone', exact: true })
    await hoursZone.waitFor()
    assert.equal(await hoursZone.inputValue(), 'America/New_York')
    await noOverflow(page)
    await page.screenshot({ path: path.join(output, `calendar-hours-${width}.png`), fullPage: true })
    await hoursZone.selectOption('Europe/Lisbon')
    await page.waitForFunction(() => window.timeZoneFixture?.writes.length === 1)
    assert.deepEqual((await writesOf(page))[0], { key: 'clock.timeZone',
      body: { scope: 'user', locked: false, value: { timeZone: 'Europe/Lisbon' } } })
    await page.waitForFunction(() => document.querySelector('[data-working-hours] select')?.value === 'Europe/Lisbon')
    assert.equal(await page.evaluate(() => window.timeZoneFixture.store['person.workingHours'].user.timeZone), undefined,
      'the hours keep no zone of their own')
    await context.close()

    // The two settings save independently. Saving one must never dismiss the other's warning.
    ;({ context, page } = await open(width, 'calendar', 'chosen', 'person.workingHours'))
    const sunday = page.getByRole('checkbox', { name: 'Sunday' })
    await sunday.check()
    const hoursWarning = page.getByRole('alert').filter({ hasText: 'Your working hours' })
    await hoursWarning.waitFor()
    await page.getByRole('combobox', { name: 'Your time zone' }).selectOption('Europe/Lisbon')
    await page.waitForFunction(() => window.timeZoneFixture.store['clock.timeZone'].user.timeZone === 'Europe/Lisbon')
    assert.equal(await page.evaluate(() => window.timeZoneFixture.store['person.workingHours'].user.days.sun), null)
    assert(await hoursWarning.isVisible())
    assert(await sunday.isChecked())
    await noOverflow(page)
    await hoursWarning.getByRole('button', { name: 'Retry' }).click()
    await hoursWarning.waitFor({ state: 'hidden' })
    await page.waitForFunction(() => window.timeZoneFixture.store['person.workingHours'].user.days.sun !== null)
    assert.deepEqual((await writesOf(page)).map(({ key }) => key),
      ['person.workingHours', 'clock.timeZone', 'person.workingHours'])
    assert(await sunday.isChecked())
    await context.close()

    ;({ context, page } = await open(width, 'calendar', 'chosen', 'clock.timeZone'))
    const calendarZone = page.getByRole('combobox', { name: 'Your time zone' })
    await calendarZone.selectOption('Europe/Lisbon')
    const zoneWarning = page.getByRole('alert').filter({ hasText: 'Your time zone' })
    await zoneWarning.waitFor()
    await page.getByRole('checkbox', { name: 'Saturday' }).check()
    await page.waitForFunction(() => window.timeZoneFixture.store['person.workingHours'].user.days.sat !== null)
    assert.equal(await calendarZone.inputValue(), 'America/New_York')
    assert(await zoneWarning.isVisible())
    await calendarZone.selectOption('Europe/Lisbon')
    await zoneWarning.waitFor({ state: 'hidden' })
    await page.waitForFunction(() => window.timeZoneFixture.store['clock.timeZone'].user.timeZone === 'Europe/Lisbon')
    assert.equal(await calendarZone.inputValue(), 'Europe/Lisbon')
    await context.close()

    // The organisation's and the team's defaults, on one page.
    ;({ context, page } = await open(width, 'organization', 'chosen'))
    const organisation = page.getByRole('combobox', { name: 'Organisation', exact: true })
    const teamDefault = page.getByRole('combobox', { name: 'This team (Design)', exact: true })
    await teamDefault.waitFor()
    assert.equal(await organisation.inputValue(), 'Europe/London')
    assert.equal(await teamDefault.inputValue(), '')
    await teamDefault.selectOption('Europe/Prague')
    await page.waitForFunction(() => window.timeZoneFixture?.writes.length === 1)
    assert.deepEqual((await writesOf(page))[0], { key: 'clock.timeZone',
      body: { scope: 'team', locked: false, teamId: '79000000-0000-4000-8000-000000000001',
        value: { timeZone: 'Europe/Prague' } } })
    await noOverflow(page)
    await page.getByRole('heading', { name: 'Time zone' }).scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(output, `organisation-defaults-${width}.png`), fullPage: true })
    await teamDefault.selectOption('')
    await page.waitForFunction(() => window.timeZoneFixture?.writes.length === 2)
    assert.equal((await writesOf(page))[1].body.value, null, 'Same as the organisation clears the team default')
    await context.close()
  }
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await stopProcess(server)
}
console.log('Time zone: device sync, Profile, Calendar hours and organisation defaults passed at 1280 and 390')
