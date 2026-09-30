import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { createCrmFixture } from './fixtures.mjs'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'

const shots = process.env.CRM_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'clients-businesses-20260930')
const contextFor = async (browser, fixture, width) => {
  const context = await browser.newContext({ viewport: { width, height: 900 } })
  await context.addInitScript(() => {
    localStorage.setItem('nessie.admin.token', 'connected-mail-e2e-token')
    class QuietWebSocket extends EventTarget { static OPEN = 1; readyState = 1; close() {} send() {} }
    window.WebSocket = QuietWebSocket
  })
  await context.route('**/api/**', (route, request) => fixture.respond(route, request))
  const page = await context.newPage(); const errors = []
  page.setDefaultTimeout(25_000); page.on('pageerror', (error) => errors.push(String(error)))
  return { context, page, errors }
}
const walk = async (browser, provider, width) => {
  const fixture = createCrmFixture(provider)
  const { context, page, errors } = await contextFor(browser, fixture, width)
  try {
    await page.goto(`${adminUrl}/comms/businesses`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { name: 'Businesses', exact: true }).waitFor()
    await page.getByRole('link', { name: /^Harbour Workshop/ }).click()
    await page.getByRole('heading', { name: 'Harbour Workshop', exact: true }).waitFor()
    await page.getByLabel('Turnover', { exact: true }).fill('125.5')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByRole('status').getByText('Saved in the CRM.', { exact: true }).waitFor()
    assert.deepEqual(fixture.calls.at(-1).body.values, { turnover: 125.5 }, 'Changed-key patch included untouched fields')
    await page.screenshot({ path: join(shots, `${provider}-${width}-business-details.png`), fullPage: true })
    assert(await page.getByLabel('Private note').count() === 0, 'Redacted value became a writable control')
    await page.getByRole('link', { name: 'Fields', exact: true }).click()
    await page.getByRole('heading', { name: 'Business custom fields', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Add field', exact: true }).click()
    let dialog = page.getByRole('dialog', { name: 'Add field', exact: true })
    await dialog.getByLabel(/^Label\s*\*?$/).fill('Opening notes')
    await dialog.getByLabel(/^Field key\s*\*?$/).fill('opening_notes')
    const noteType = provider === 'hubspot' ? 'textarea' : 'text'
    await dialog.getByLabel('Type', { exact: true }).selectOption(noteType)
    await page.screenshot({ path: join(shots, `${provider}-${width}-field-definition.png`), fullPage: true })
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByText('Opening notes', { exact: true }).waitFor()
    assert.equal(fixture.fields.businesses.find((field) => field.key === 'opening_notes')?.type, noteType)
    const row = page.getByRole('list').getByRole('listitem').filter({ hasText: 'Opening notes' })
    await row.getByRole('button', { name: 'Edit', exact: true }).click()
    dialog = page.getByRole('dialog', { name: 'Edit', exact: true })
    assert(await dialog.getByLabel('Field key').isDisabled(), 'Saved field key remained editable')
    assert(await dialog.getByLabel('Type').isDisabled(), 'Saved field type remained editable')
    await dialog.getByLabel(/^Label\s*\*?$/).fill('Hours notes')
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByText('Hours notes', { exact: true }).waitFor()
    await page.goto(`${adminUrl}/comms/businesses/${provider}/${fixture.ids.team}/record-1`)
    await page.getByLabel('Hours notes', { exact: true }).fill('Weekdays 09:00–17:00')
    fixture.setRefuse(true)
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByRole('alert').waitFor()
    assert.equal(fixture.records.businesses.values.opening_notes, undefined, 'Refused write reached CRM fixture')
    fixture.setRefuse(false)
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByRole('status').getByText('Saved in the CRM.', { exact: true }).waitFor()
    assert.equal(fixture.records.businesses.values.opening_notes, 'Weekdays 09:00–17:00')
    await page.getByRole('link', { name: 'Fields', exact: true }).click()
    await page.getByRole('list').getByRole('listitem').filter({ hasText: 'Hours notes' })
      .getByRole('button', { name: 'Archive', exact: true }).click()
    dialog = page.getByRole('dialog', { name: 'Archive Hours notes?', exact: true })
    await dialog.getByRole('button', { name: 'Archive', exact: true }).click()
    if (provider === 'deepcrm') {
      await dialog.getByText('This will hide 1 existing value. Proceed?', { exact: true }).waitFor()
      assert(fixture.fields.businesses.some((field) => field.key === 'opening_notes'), 'Challenge pretended to archive')
      await dialog.getByRole('button', { name: 'Confirm', exact: true }).click()
    }
    await dialog.waitFor({ state: 'hidden' })
    assert(!fixture.fields.businesses.some((field) => field.key === 'opening_notes'))
    await page.goto(`${adminUrl}/comms/customers/${provider}/${fixture.ids.team}/record-1`)
    await page.getByRole('heading', { name: 'Casey Morgan', exact: true }).waitFor()
    await page.getByLabel('Loyalty', { exact: true }).fill('7')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByRole('status').getByText('Saved in the CRM.', { exact: true }).waitFor()
    assert.equal(fixture.records.contacts.values.loyalty, 7)
    assert.equal(fixture.records.businesses.values.turnover, 125.5, 'Same-id contact write reached a company')
    await page.getByRole('link', { name: 'Fields', exact: true }).click()
    await page.getByRole('heading', { name: 'Contact custom fields', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Add field', exact: true }).click()
    dialog = page.getByRole('dialog', { name: 'Add field', exact: true })
    await dialog.getByLabel(/^Label\s*\*?$/).fill('Preference')
    await dialog.getByLabel(/^Field key\s*\*?$/).fill('preference')
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByText('Preference', { exact: true }).waitFor()
    await page.goto(`${adminUrl}/comms/customers/${provider}/${fixture.ids.team}/record-1`)
    await page.getByLabel('Preference', { exact: true }).fill('Morning calls')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByRole('status').getByText('Saved in the CRM.', { exact: true }).waitFor()
    assert.equal(fixture.records.contacts.values.preference, 'Morning calls')
    await page.screenshot({ path: join(shots, `${provider}-${width}-contact-custom-values.png`), fullPage: true })
    await page.goto(`${adminUrl}/comms/customers/${provider}/external-team/record-1`)
    await page.getByRole('heading', { name: 'Casey Morgan', exact: true }).waitFor()
    fixture.setAmbiguousLegacy(true)
    await page.goto(`${adminUrl}/comms/customers/${provider}/external-team/record-1`)
    await page.getByText('Customer record is unavailable.', { exact: true }).waitFor()
    assert.equal(await page.getByLabel('Loyalty', { exact: true }).count(), 0, 'Ambiguous legacy URL picked a team')
    await page.goto(`${adminUrl}/comms/customers/${provider}/${fixture.ids.team}/record-1`)
    await page.getByRole('heading', { name: 'Casey Morgan', exact: true }).waitFor()
    await page.goto(`${adminUrl}/comms/businesses`)
    await page.getByRole('button', { name: 'Add business', exact: true }).click()
    dialog = page.getByRole('dialog', { name: 'Add business', exact: true })
    assert.equal(await dialog.getByRole('combobox', { name: /Team/ }).count(), 0, 'Global creation had a redundant team selector')
    await dialog.getByLabel(/^Name\s*\*?$/).fill('New Workshop')
    await dialog.getByRole('button', { name: 'Create business', exact: true }).click()
    await page.waitForURL('**/created-business')
    await page.getByRole('heading', { name: 'New Workshop', exact: true }).waitFor()
    assert.deepEqual(errors, [])
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Page overflowed horizontally')
    console.log(`PASS ${provider} at ${width}: business create/edit, fields create/edit/archive, contacts values, redaction and refusal`)
  } catch (error) {
    await page.screenshot({ path: join(shots, `${provider}-${width}-failure.png`), fullPage: true })
    console.error(JSON.stringify({ url: page.url(), errors, body: await page.locator('body').innerText() }))
    throw error
  } finally { await context.close() }
}
await mkdir(shots, { recursive: true })
const admin = await startAdmin()
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
try {
  await warmAdmin(browser, '/comms/businesses')
  for (const provider of ['hubspot', 'deepcrm']) for (const width of [1440, 390]) await walk(browser, provider, width)
} finally { await browser.close(); await admin.stop() }
