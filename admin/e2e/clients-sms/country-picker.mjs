import assert from 'node:assert/strict'
import { join } from 'node:path'
import { allCountries, countryOption, numberCountry } from './select-country.mjs'

const openDialog = async (page, origin) => {
  await page.goto(origin + '/admin/phone-numbers')
  await page.getByRole('button', { name: 'Add number', exact: true }).click({ timeout: 90_000 })
  const dialog = page.getByRole('dialog', { name: 'Add number', exact: true })
  await numberCountry(dialog).waitFor()
  return dialog
}

const search = async (input, term) => {
  if (await input.getAttribute('aria-expanded') !== 'true') await input.click()
  await input.fill(term)
}

const icons = (row) => row.locator('[data-country-feature]')
const verifyFeatures = async (row, expected) => {
  await icons(row).nth(expected.length - 1).waitFor()
  assert.deepEqual((await icons(row).evaluateAll((items) => items.map((item) => item.dataset.countryFeature))).sort(),
    [...expected].sort())
}

const verifyIconLayout = async (option, code, expected) => {
  // The popover can still be moving as the filtered option appears. Read all positions in the same frame.
  const { row, flag, positions } = await option.evaluate((optionRow, country) => {
    const flag = optionRow.querySelector('[data-country-flag="' + country + '"]')
    const positions = [...optionRow.querySelectorAll('[data-country-feature]')].map((item) => {
      const { x, y, width, height } = item.getBoundingClientRect()
      return { x: x + width / 2, y: Math.round(y + height / 2) }
    })
    return { row: optionRow.getBoundingClientRect().toJSON(), flag: flag?.getBoundingClientRect().toJSON(), positions }
  }, code)
  assert.ok(flag && flag.width > 0 && flag.x < row.x + row.width / 2, code + ' flag on the left')
  const lines = Map.groupBy(positions, (entry) => entry.y)
  assert.deepEqual([...lines.values()].map((line) => line.length), expected, code + ' icon row lengths')
  for (const { x } of positions) assert.ok(x > row.x + row.width / 2, code + ' icons on the right')
  const centre = positions.reduce((sum, entry) => sum + entry.y, 0) / positions.length
  if (expected.length === 1) assert.ok(Math.abs(centre - (row.y + row.height / 2)) < 3,
    code + ' single line centered vertically')
}

const verifyAddressChoices = async (page, dialog) => {
  const input = numberCountry(dialog)
  const toggle = allCountries(dialog)
  assert.equal(await toggle.isChecked(), false)
  assert.ok((await toggle.boundingBox()).y < (await input.boundingBox()).y, 'Switch above the country')
  await search(input, 'Netherlands')
  await verifyFeatures(countryOption(page, 'NL'), ['sms', 'mobile'])
  await input.press('Escape')
  await toggle.click()
  await search(input, 'NL')
  await verifyFeatures(countryOption(page, 'NL'), ['mobile', 'local', 'sms', 'calls'])
  await input.press('Escape')
  await toggle.click()

  const business = dialog.getByLabel('Legal business', { exact: true })
  await business.selectOption('5cc81f55-3405-45e7-8685-112fe460ffff')
  await search(input, 'AT')
  await countryOption(page, 'AT').waitFor()
  await search(input, 'Germany')
  await page.getByText('No matching countries.', { exact: true }).waitFor()
  await countryOption(page, 'DE').waitFor({ state: 'hidden' })
  await input.press('Escape')
  await business.selectOption('51116d69-9e0e-4605-8f3d-8f2cdd417736')
  await search(input, 'Germany')
  await countryOption(page, 'DE').waitFor()
  await search(input, 'Austria')
  await page.getByText('No matching countries.', { exact: true }).waitFor()
  await countryOption(page, 'AT').waitFor({ state: 'hidden' })
  await input.press('Escape')
  await business.selectOption('new')
}

const verifyStockRows = async (page, dialog, width) => {
  const input = numberCountry(dialog)
  const toggle = allCountries(dialog)
  await search(input, 'Sweden')
  await verifyFeatures(countryOption(page, 'SE'), ['calls', 'national'])
  await input.press('ArrowDown')
  await input.press('Enter')
  await page.waitForURL((url) => url.searchParams.get('country') === 'SE')
  await dialog.getByText('+46 10 000 789', { exact: true }).waitFor()
  await dialog.getByText('You can use a business address in any country.', { exact: true }).waitFor()
  await search(input, 'UK')
  await input.press('Escape')
  assert.equal(await input.inputValue(), 'Sweden')
  assert.ok(await dialog.isVisible())
  await toggle.click()
  for (const [code, features, rows] of [
    ['FR', ['local'], [1]],
    ['SE', ['calls', 'national'], [2]],
    ['GB', ['calls', 'sms', 'mobile'], [2, 1]],
    ['NL', ['calls', 'sms', 'mobile', 'local'], [2, 2]],
    ['CZ', ['calls', 'sms', 'mobile', 'national', 'toll-free'], [3, 2]],
    ['SK', ['calls', 'sms', 'mobile', 'local', 'national', 'toll-free'], [3, 3]],
  ]) {
    await search(input, code)
    const row = countryOption(page, code)
    await verifyFeatures(row, features)
    await verifyIconLayout(row, code, rows)
    if (width === 1280 && code === 'SK') {
      for (const name of ['Calling', 'SMS', 'Mobile numbers', 'Local (geographic) numbers', 'National numbers', 'Toll-free numbers']) {
        await row.getByRole('img', { name, exact: true }).hover()
        const tooltip = page.getByRole('tooltip')
        await tooltip.filter({ hasText: name }).waitFor()
        assert.equal(await tooltip.textContent(), name)
      }
      assert.equal(await input.getAttribute('aria-expanded'), 'true')
    }
  }
  await search(input, 'US')
  await countryOption(page, 'US').waitFor()
  assert.equal(await icons(countryOption(page, 'US')).count(), 0)
  await search(input, 'SK')
  await countryOption(page, 'SK').click()
  await dialog.getByText('Preview numbers', { exact: true }).waitFor()
  await dialog.getByText('Showing 3 of 12 found. Choose your number after approval.', { exact: true }).waitFor()
  for (const suffix of [789, 790, 791]) await dialog.getByText('+421 900 000 ' + suffix, { exact: true }).waitFor()
  assert.equal(await dialog.getByText('+421 900 000 792', { exact: true }).count(), 0)
}

const verifySummaryRecovery = async (page, origin) => {
  let failed = true
  const france = '**/api/v1/comms/sms-administration/countries/FR/choices'
  await page.route(france, (route) => failed
    ? route.fulfill({ status: 503, json: { error: { code: 'SMS_OPERATION_UNAVAILABLE', message: 'Unavailable' } } })
    : route.continue())
  try {
    const dialog = await openDialog(page, origin)
    const input = numberCountry(dialog)
    await search(input, 'France')
    const retry = page.getByRole('button', { name: 'Retry', exact: true })
    await retry.waitFor()
    assert.equal(await countryOption(page, 'FR').count(), 0)
    failed = false
    const recovered = page.waitForResponse((response) => response.url().endsWith('/FR/choices') && response.ok())
    await retry.click()
    await recovered
    await retry.waitFor({ state: 'hidden' })
    await input.press('Escape')
    await allCountries(dialog).click()
    await search(input, 'France')
    await countryOption(page, 'FR').waitFor()
  } finally { await page.unroute(france) }

  const germany = '**/api/v1/comms/sms-administration/countries/DE/choices'
  const reads = []
  const hold = Promise.withResolvers()
  await page.route(germany, async (route) => {
    reads.push(route.request())
    await hold.promise
    await route.continue()
  })
  try {
    const dialog = await openDialog(page, origin)
    const input = numberCountry(dialog)
    const started = page.waitForRequest(germany)
    await allCountries(dialog).click()
    await search(input, 'Germany')
    await started
    await input.press('Escape')
    await search(input, 'Sweden')
    await verifyFeatures(countryOption(page, 'SE'), ['calls', 'national'])
    assert.equal(await countryOption(page, 'DE').count(), 0)
    await search(input, 'Germany')
    hold.resolve()
    await verifyFeatures(countryOption(page, 'DE'), ['calls', 'sms', 'mobile'])
    assert.equal(reads.length, 1, 'Reopening reuses the country read already in flight')
  } finally { hold.resolve(); await page.unroute(germany) }
}

export const verifyCountryPicker = async ({ page, origin, artifacts, control }) => {
  for (const width of [1280, 390]) {
    await control({ reset: true, scenario: 'country-picker' })
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    const dialog = await openDialog(page, origin)
    const reads = async () => (await control({})).calls.filter((call) => call.path.startsWith('/api/v1/comms/sms-administration/countries/'))
    assert.equal((await reads()).filter((call) => call.path.endsWith('/choices')).length, 0)
    const input = numberCountry(dialog)
    await input.click()
    await countryOption(page, 'GB').waitFor()
    await countryOption(page, 'SE').waitFor()
    const visible = await page.getByRole('listbox').getByRole('option').evaluateAll((rows) =>
      rows.map((row) => row.getAttribute('aria-label')))
    assert.deepEqual(visible, ['Czechia', 'Netherlands', 'Slovakia', 'Sweden', 'United Kingdom'],
      'Only eligible countries, sorted by their displayed name')
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (width === 1280) {
      await countryOption(page, 'CZ').getByRole('img', { name: 'Toll-free numbers', exact: true }).hover()
      await page.getByRole('tooltip').filter({ hasText: 'Toll-free numbers' }).waitFor()
    } else await page.mouse.move(0, 0)
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: join(artifacts, 'country-picker-' + width + '.png'), animations: 'disabled' })
    const first = await input.getAttribute('aria-activedescendant')
    await input.press('ArrowDown')
    assert.notEqual(await input.getAttribute('aria-activedescendant'), first)
    await input.press('ArrowUp')
    assert.equal(await input.getAttribute('aria-activedescendant'), first)
    await input.press('Escape')
    assert.ok(!new URL(page.url()).searchParams.has('country'))
    await verifyAddressChoices(page, dialog)
    assert.equal((await reads()).filter((call) => call.path.endsWith('/numbers')).length, 0)
    await verifyStockRows(page, dialog, width)
    const calls = await reads()
    const paths = calls.filter((call) => call.path.endsWith('/choices')).map((call) => call.path)
    assert.equal(new Set(paths).size, paths.length, 'One summary per country while switching filters and businesses')
    assert.deepEqual(calls.filter((call) => call.path.endsWith('/numbers')).map((call) => call.path),
      ['/api/v1/comms/sms-administration/countries/SE/numbers', '/api/v1/comms/sms-administration/countries/SK/numbers'])
  }
  await verifySummaryRecovery(page, origin)
  const phone = await page.context().browser().newContext({ viewport: { width: 390, height: 844 }, isMobile: true,
    hasTouch: true, locale: 'en-GB', storageState: await page.context().storageState() })
  try {
    const mobile = await phone.newPage()
    const dialog = await openDialog(mobile, origin)
    await numberCountry(dialog).tap()
    const czech = countryOption(mobile, 'CZ')
    const tollFree = czech.locator('[data-country-feature="toll-free"]')
    await tollFree.tap()
    await mobile.getByRole('tooltip').filter({ hasText: /^Toll-free numbers$/ }).waitFor()
    assert.ok(await mobile.getByRole('listbox').isVisible())
    await czech.getByText('Czechia', { exact: true }).tap()
    await mobile.waitForURL((url) => url.searchParams.get('country') === 'CZ')
  } finally { await phone.close() }
  await page.evaluate(() => localStorage.setItem('nessie.language', 'cs'))
  try {
    await page.goto(origin + '/admin/phone-numbers/new')
    const input = page.getByRole('combobox', { name: 'Země telefonního čísla', exact: true })
    await search(input, 'svedsko')
    await page.getByRole('option', { name: 'Švédsko', exact: true }).click()
    await page.waitForURL((url) => url.searchParams.get('country') === 'SE')
    await page.getByText('+46 10 000 789', { exact: true }).waitFor()
    assert.equal(await input.inputValue(), 'Švédsko')
  } finally { await page.evaluate(() => localStorage.removeItem('nessie.language')) }
}
