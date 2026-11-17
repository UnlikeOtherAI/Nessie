import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'
import { createProfileFixture } from './profile-fixture.mjs'
import { createCommsPage } from '../comms/page.mjs'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'

const shots = process.env.CRM_PROFILE_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'rich-clients-20260930')
const expectInlineValidation = process.env.FORM_VALIDATION_EXPECT_INLINE !== '0'
// `CRM_PROFILE_WIDTHS=1280,390` walks only those widths.
const widths = (process.env.CRM_PROFILE_WIDTHS || '1280,820,390').split(',').map(Number)
const shot = async (page, name) => {
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    `Rich profile overflowed horizontally: ${name}`)
  await page.screenshot({ path: join(shots, name), fullPage: true })
}
const field = (scope, name) => scope.getByRole('group', { name: new RegExp(`^${name}\\s*\\*?$`) })
const headerLink = async (page, name) => {
  // The screen left behind stays mounted under the one in front, so only what is visible counts.
  const link = page.getByRole('link', { name, exact: true }).filter({ visible: true }).first()
  const more = page.getByRole('button', { name: 'More page actions', exact: true }).filter({ visible: true }).first()
  await link.or(more).first().waitFor()
  if (await link.isVisible() || !(await more.isVisible())) await link.click()
  else { await more.click(); await page.getByRole('menuitem', { name, exact: true }).click() }
}
const section = async (page, name) => {
  const tab = page.getByRole('tab', { name, exact: true })
  const menu = page.getByRole('button', { name: 'Record sections', exact: true })
  await tab.or(menu).waitFor()
  if (await menu.isVisible()) {
    await menu.click()
    await page.getByRole('option', { name, exact: true }).click()
  } else await tab.click()
}
// The fields a person fills in first, then the rest behind "More fields (n)".
const details = async (scope) => {
  await scope.getByLabel(/^Name\s*\*?$/).or(scope.getByRole('group', { name: /^Name\s*\*?$/ })).first().waitFor()
  const more = scope.getByText(/^More fields/)
  if (await more.count() && !(await more.evaluate((summary) => summary.parentElement.open))) await more.click()
}
/** A screen sliding in stays inert until it lands; what is typed into it before then goes nowhere. */
const live = (page, locator) => locator.and(page.locator(':not([inert] *)'))
/** A record's field saves as it changes: waits for the write, then for the form's line to say it landed. */
const saved = async (page, fixture, before) => {
  for (let tries = 0; fixture.writes.length <= before && tries < 100; tries += 1) await page.waitForTimeout(100)
  assert(fixture.writes.length > before, 'The change was never sent')
  await page.getByRole('status').getByText('Saved', { exact: true }).waitFor()
}
const reference = async (scope, label, name) => {
  const group = field(scope, label)
  await group.getByRole('button', { name: 'Choose a record', exact: true }).click()
  await group.getByRole('button', { name, exact: true }).click()
}
const address = async (scope, label, city) => {
  const group = field(scope, label)
  await group.getByLabel('Street and number', { exact: true }).fill('12 Harbour Street')
  await group.getByLabel('City', { exact: true }).fill(city)
  await group.getByLabel('Country', { exact: true }).selectOption('GB')
}
const submit = async (page, title) => {
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: /^(Create business|Create record|Add client|Add affiliation|Add location)$/ }).click()
  await dialog.waitFor({ state: 'hidden' })
  await page.getByRole('heading', { name: title, exact: true }).waitFor()
  return decodeURIComponent(new URL(page.url()).pathname.split('/').at(-1))
}
const affiliation = async (page, name) => {
  await section(page, 'People')
  await page.getByRole('button', { name: 'Add affiliation', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel(/^Name\s*\*?$/).fill(name)
  await reference(dialog, 'Person', 'Casey Morgan')
  await details(dialog)
  await dialog.getByLabel('Start date', { exact: true }).fill('2026-01-01')
  return submit(page, name)
}
const location = async (page, name, city) => {
  await section(page, 'Locations')
  await page.getByRole('button', { name: 'Add location', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel(/^Name\s*\*?$/).fill(name)
  await details(dialog)
  await dialog.getByLabel('Type', { exact: true }).selectOption('venue')
  await address(dialog, 'Address', city)
  const hours = field(dialog, 'Opening hours')
  await hours.getByLabel(/Time zone/).fill('Europe/London')
  await hours.getByLabel('Monday', { exact: true }).selectOption('intervals')
  await hours.getByLabel('Opens', { exact: true }).fill('20:00')
  await hours.getByLabel('Closing day', { exact: true }).selectOption('1')
  await hours.getByLabel('Closes', { exact: true }).fill('02:00')
  await hours.getByRole('button', { name: 'Add exception', exact: true }).click()
  await hours.getByLabel(/^Date\s*\*?$/).fill('2026-10-05')
  return submit(page, name)
}
const walk = async (browser, provider, width) => {
  const fixture = createProfileFixture(provider)
  const { page, context } = await createCommsPage(browser, fixture, width, 1000)
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  const recordPath = (role, id) => `${adminUrl}/comms/records/${provider}/${fixture.ids.team}/${fixture.objects[role]}/${id}`
  try {
    await page.goto(`${adminUrl}/comms/businesses`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Add business', exact: true }).click()
    let dialog = page.getByRole('dialog')
    assert.equal(await dialog.getByRole('combobox', { name: /Team/ }).count(), 0)
    await dialog.getByLabel(/^Name\s*\*?$/).fill('Harbour Hospitality')
    await details(dialog)
    await dialog.getByLabel('Legal name', { exact: true }).fill('Harbour Hospitality Ltd')
    await address(dialog, 'Registered address', 'Bristol')
    const business = await submit(page, 'Harbour Hospitality')
    const nativeBusiness = fixture.records.get(fixture.objects.business).get(business)
    nativeBusiness.values.registered_address.native_extension = { delivery_gate: 'west' }
    nativeBusiness.values.preferences = provider === 'deepcrm'
      ? { delivery: 'At reception', native_note: 'preserve-json' } : 'At reception'
    await page.reload({ waitUntil: 'domcontentloaded' })
    assert.equal(await page.getByRole('button', { name: 'Save', exact: true }).count(), 0, 'The record form kept a Save button')
    let before = fixture.writes.length
    const city = field(page, 'Registered address').getByLabel('City', { exact: true })
    await city.fill('Bath')
    await city.blur()
    await saved(page, fixture, before)
    assert.deepEqual(Object.keys(fixture.writes.at(-1).body.values), ['registered_address'])
    assert.equal(nativeBusiness.values.registered_address.city, 'Bath')
    assert.deepEqual(nativeBusiness.values.registered_address.native_extension, { delivery_gate: 'west' })
    assert.equal(await page.getByLabel('Private note', { exact: true }).count(), 0)
    before = fixture.writes.length
    const preferences = page.getByLabel(provider === 'deepcrm' ? 'Delivery instructions' : 'Preferences', { exact: true })
    await preferences.fill('Use west gate')
    await preferences.blur()
    await saved(page, fixture, before)
    if (provider === 'deepcrm') assert.equal(nativeBusiness.values.preferences.native_note, 'preserve-json')
    await shot(page, `${provider}-${width}-business.png`)

    const addressDraft = async (id, expected, parentName, nextName) => {
      await page.goto(recordPath('business', id))
      await section(page, 'Relationships')
      await page.getByRole('button', { name: 'Add address', exact: true }).click()
      const popup = page.getByRole('dialog')
      await popup.getByText(`For ${parentName}`, { exact: true }).waitFor()
      await popup.getByLabel(/^Name\s*\*?$/).waitFor()
      assert.equal(await popup.getByLabel(/^Name\s*\*?$/).inputValue(), expected)
      await field(popup, 'Customer').getByRole('link', { name: parentName, exact: true }).waitFor()
      await popup.getByLabel(/^Name\s*\*?$/).fill(nextName)
      await page.keyboard.press('Escape')
      await popup.waitFor({ state: 'hidden' })
    }
    await addressDraft(business, '', 'Harbour Hospitality', 'Hospitality delivery address')
    await addressDraft('second-business', '', 'Harbour Holdings', 'Holdings billing address')
    await addressDraft(business, 'Hospitality delivery address', 'Harbour Hospitality', 'Hospitality delivery address')
    await page.goto(recordPath('business', business))
    const first = await location(page, 'Harbour Bristol', 'Bristol')
    const firstValues = fixture.records.get(fixture.objects.location).get(first).values
    assert.equal(firstValues.nessie_owned_by[0].recordId, business)
    assert.deepEqual(firstValues.opening_hours.weekly.mon.intervals, [{ start: 1200, end: 120, endDayOffset: 1 }])
    assert.deepEqual(firstValues.opening_hours.exceptions, [{ date: '2026-10-05', hours: { state: 'closed', intervals: [] } }])
    await field(page, 'Opening hours').getByLabel(/Time zone/).scrollIntoViewIfNeeded()
    await shot(page, `${provider}-${width}-location-hours.png`)
    await field(page, 'Opening hours').getByLabel(/^Date\s*\*?$/).scrollIntoViewIfNeeded()
    await shot(page, `${provider}-${width}-location-closure.png`)
    const ended = await affiliation(page, 'Bristol manager')
    await page.getByLabel('End date', { exact: true }).first().fill('2026-09-30')
    await page.getByRole('button', { name: 'End affiliation', exact: true }).click()
    await page.waitForFunction(() => !document.querySelector('button') || ![...document.querySelectorAll('button')]
      .some((button) => button.textContent === 'End affiliation'))
    assert.equal(fixture.records.get(fixture.objects.affiliation).get(ended).values.end_date, '2026-09-30')
    await page.goto(recordPath('business', business))
    const second = await location(page, 'Harbour London', 'London')
    await affiliation(page, 'London manager')
    await page.goto(recordPath('business', 'second-business'))
    await affiliation(page, 'Group adviser')
    await page.goto(recordPath('person', 'person-1'))
    // A person's record is the page about them, at the generic address too:
    // who they are in Clients sits under their CRM fields.
    await page.getByTestId('person-reach').getByText('No conversations linked yet', { exact: true }).waitFor()
    await section(page, 'Details')
    await page.getByRole('heading', { name: 'Emails and numbers', exact: true }).waitFor()
    assert.equal(await page.getByRole('tab', { name: 'Conversations', exact: true }).count(), 0,
      'A person nobody has reached showed an empty Conversations tab')
    await section(page, 'Affiliations')
    assert.equal(await page.getByRole('button', { name: 'Add financial observation', exact: true }).count(), 0)
    assert.equal(await page.getByRole('button', { name: 'Add social profile', exact: true }).count(), 0)
    for (const name of ['Bristol manager', 'London manager', 'Group adviser'])
      await page.getByRole('link', { name: new RegExp(`^${name}`) }).waitFor()
    assert.equal(fixture.records.get(fixture.objects.affiliation).size, 3, 'Concurrent/history affiliations were overwritten')
    await shot(page, `${provider}-${width}-person-affiliations.png`)
    if (provider === 'deepcrm') {
      await section(page, 'Details')
      before = fixture.writes.length
      const first = field(page, 'Name').getByLabel('First name', { exact: true })
      await first.fill('Casey Jean')
      await first.press('Enter')
      await saved(page, fixture, before)
      assert.equal(fixture.records.get(fixture.objects.person).get('person-1').values.name.first, 'Casey Jean')
      assert.equal(fixture.records.get(fixture.objects.person).get('person-1').values.name.native_extension, 'preserve-name')
    }

    await page.goto(recordPath('business', business))
    await section(page, 'Relationships')
    await page.getByRole('button', { name: 'Add financial observation', exact: true }).click()
    dialog = page.getByRole('dialog')
    await dialog.getByLabel(/^Name\s*\*?$/).fill('2025 reported turnover')
    await dialog.getByLabel(/^Metric\s*\*?$/).selectOption('turnover')
    await field(dialog, 'Amount and currency').getByLabel('Amount', { exact: true }).fill('12345678901234567890.1234')
    await field(dialog, 'Amount and currency').getByLabel('Currency', { exact: true }).selectOption('GBP')
    await dialog.getByLabel(/^Period start\s*\*?$/).fill('2025-01-01')
    await dialog.getByLabel(/^Period end\s*\*?$/).fill('2025-12-31')
    await dialog.getByLabel(/^Observed on\s*\*?$/).fill('2026-09-30')
    await dialog.getByLabel(/^Source\s*\*?$/).fill('Annual accounts')
    await dialog.getByLabel(/^Basis\s*\*?$/).selectOption('reported')
    const observation = await submit(page, '2025 reported turnover')
    assert.equal(fixture.records.get(fixture.objects.financial_observation).get(observation).values.money.amount,
      '12345678901234567890.1234')
    await shot(page, `${provider}-${width}-financial-observation.png`)
    fixture.add('financial_observation', 'previous-turnover', { name: '2024 reported turnover', metric: 'turnover',
      money: { amount: '875000.0001', currency: 'GBP' }, period_start: '2024-01-01', period_end: '2024-12-31',
      observed_on: '2025-09-30', source: '2024 annual accounts', basis: 'reported',
      entity: { objectId: fixture.objects.business, recordId: business } })
    nativeBusiness.values.current_turnover = { objectId: fixture.objects.financial_observation,
      recordId: 'previous-turnover', displayName: '2024 reported turnover' }
    await page.goto(recordPath('business', business))
    await section(page, 'Relationships')
    await page.getByRole('button', { name: 'Relationship', exact: true }).click()
    await page.locator(`[data-relationship-value="${fixture.mapping.relations.current_turnover[0]}:from"]`).click()
    await page.getByRole('button', { name: 'Choose from Financial observations', exact: true }).click()
    await page.getByRole('button', { name: '2025 reported turnover', exact: true }).click()
    await page.getByText('Replace 2024 reported turnover with 2025 reported turnover.', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Select this turnover', exact: true }).click()
    await page.getByRole('link', { name: /^2025 reported turnover/ }).waitFor()
    assert.equal(nativeBusiness.values.current_turnover.recordId, observation)
    assert.equal(fixture.records.get(fixture.objects.financial_observation).size, 2)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByRole('link', { name: /^2025 reported turnover/ }).waitFor()
    await shot(page, `${provider}-${width}-selected-turnover.png`)
    await page.getByRole('button', { name: 'Add social profile', exact: true }).click()
    dialog = page.getByRole('dialog')
    await dialog.getByLabel(/^Name\s*\*?$/).fill('Company LinkedIn')
    const socialUrl = dialog.getByLabel(/^URL\s*\*?$/)
    await socialUrl.fill('not a URL')
    await dialog.getByRole('button', { name: /Add social profile|Create social profile|Create record/ }).click()
    if (expectInlineValidation) {
      assert.equal(await socialUrl.getAttribute('aria-invalid'), 'true', 'An invalid URL had no inline error')
      await dialog.getByRole('alert').waitFor()
    }
    await shot(page, `${provider}-${width}-social-profile-invalid-url.png`)
    await socialUrl.fill('https://www.linkedin.com/company/harbour-example')
    await submit(page, 'Company LinkedIn')

    if (provider === 'hubspot' && width === 1280) {
      fixture.add('business', 'another-holding', { name: 'Another holding' })
      nativeBusiness.values.nessie_legal_parent = { objectId: fixture.objects.business,
        recordId: 'second-business', displayName: 'Harbour Holdings' }
      await page.goto(recordPath('business', business))
      await section(page, 'Structure')
      await page.getByRole('button', { name: 'Choose a record', exact: true }).click()
      await page.getByRole('button', { name: 'Another holding', exact: true }).click()
      await page.getByText('Replace Harbour Holdings with Another holding.', { exact: true }).waitFor()
      fixture.setPartial(true)
      await page.getByRole('button', { name: 'Replace parent', exact: true }).click()
      await page.getByRole('button', { name: 'Resume replacement', exact: true }).waitFor()
      assert.equal(nativeBusiness.values.nessie_legal_parent, null)
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.getByRole('button', { name: 'Resume replacement', exact: true }).waitFor()
      await shot(page, 'hubspot-replacement-reload.png')
      await page.getByRole('button', { name: 'Resume replacement', exact: true }).click()
      await page.getByRole('link', { name: /^Another holding/ }).waitFor()
      assert.equal(nativeBusiness.values.nessie_legal_parent.recordId, 'another-holding')
      assert.equal(await page.getByRole('button', { name: 'Resume replacement', exact: true }).count(), 0)
    }

    await page.goto(`${adminUrl}/comms/locations`)
    for (const name of ['Harbour Bristol', 'Harbour London']) await page.getByRole('link', { name: new RegExp(`^${name}`) }).waitFor()
    await page.getByRole('link', { name: /^Harbour London/ }).click()
    await page.getByRole('heading', { name: 'Harbour London', exact: true }).waitFor()
    assert.equal(new URL(page.url()).pathname.split('/').at(-1), second)

    await page.goto(`${adminUrl}/comms/objects/${provider}/${fixture.ids.team}`)
    await page.getByRole('button', { name: 'New record type', exact: true }).click()
    dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'New record type', exact: true }).click()
    const singular = dialog.getByLabel(/^Singular name\s*\*?$/)
    if (expectInlineValidation) {
      assert.equal(await singular.getAttribute('aria-invalid'), 'true', 'An empty record type name had no inline error')
      await dialog.getByRole('alert').getByText('Required', { exact: true }).waitFor()
    }
    await shot(page, `${provider}-${width}-object-definition-validation.png`)
    await dialog.getByLabel(/^Singular name\s*\*?$/).fill('Vehicle')
    await dialog.getByLabel(/^Plural name\s*\*?$/).fill('Vehicles')
    await dialog.getByLabel(/^Record type key\s*\*?$/).fill('vehicle')
    await dialog.getByLabel(/^Description\s*\*?$/).fill('Vehicles operated for clients')
    await dialog.getByRole('button', { name: 'New record type', exact: true }).click()
    if (provider === 'deepcrm') {
      await dialog.getByText('Create the Vehicles record type?', { exact: true }).waitFor()
      assert(await dialog.getByLabel(/^Record type key\s*\*?$/).isDisabled(), 'Native confirmation left proposed object editable')
      assert.equal(fixture.writes.filter((write) => write.type === 'object').length, 0)
      await dialog.getByRole('button', { name: 'Confirm', exact: true }).click()
    }
    await dialog.waitFor({ state: 'hidden' })
    await page.getByRole('heading', { name: 'Vehicles', exact: true }).waitFor()
    // The header's Create record; an empty directory offers the same in its table.
    await page.getByRole('button', { name: 'Create record', exact: true }).first().click()
    await page.getByRole('dialog').getByLabel(/^Name\s*\*?$/).fill('Harbour van')
    await submit(page, 'Harbour van')
    await headerLink(page, 'Fields')
    await page.getByRole('button', { name: 'Add field', exact: true }).click()
    dialog = page.getByRole('dialog')
    await dialog.getByLabel(/^Name\s*\*?$/).fill('Registration')

    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    await headerLink(page, 'Record types')
    await page.getByRole('link', { name: 'Vehicles', exact: true }).click()
    await page.getByRole('link', { name: /^Harbour van/ }).click()
    await details(page)
    before = fixture.writes.length
    const registration = live(page, page.getByLabel('Registration', { exact: true }))
    await registration.fill('AB26 CRM')
    await registration.press('Enter')
    await saved(page, fixture, before)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByLabel('Registration', { exact: true }).waitFor()
    assert.equal(await page.getByLabel('Registration', { exact: true }).inputValue(), 'AB26 CRM')
    await shot(page, `${provider}-${width}-custom-record.png`)

    fixture.setOtherIdentity(true)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByText('Customer record is unavailable.', { exact: true }).waitFor()
    assert.equal(await page.getByLabel('Registration', { exact: true }).count(), 0, 'Private editor survived an identity switch')
    assert.equal(await page.getByText('AB26 CRM', { exact: true }).count(), 0)
    assert.deepEqual(errors, [])
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Rich profile overflowed horizontally')
    console.log(`PASS rich ${provider} at ${width}: two venues, overnight hours/closure, three affiliations/history, precise turnover, socials and native custom record/field`)
  } catch (error) {
    await page.screenshot({ path: join(shots, `${provider}-${width}-failure.png`), fullPage: true })
    console.error(JSON.stringify({ url: page.url(), body: await page.locator('body').innerText(), errors }))
    throw error
  } finally { await context.close() }
}
await mkdir(shots, { recursive: true })
const admin = await startAdmin()
const browser = withShellBoot(await chromium.launch(
  { headless: true, executablePath: process.env.CHROMIUM_PATH || undefined }))
try {
  await warmAdmin(browser, '/comms/businesses')
  for (const provider of ['hubspot', 'deepcrm']) for (const width of widths) await walk(browser, provider, width)
} finally { await browser.close(); await admin.stop() }
