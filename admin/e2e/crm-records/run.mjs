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
// A record's tabs, as a strip on a wide screen or the sections menu on a phone.
const sectionNames = async (page) => {
  const menu = page.locator('button[aria-label="Record sections"][aria-haspopup="listbox"]')
  await page.getByRole('tab').first().or(menu).waitFor()
  if (!(await menu.isVisible())) return page.getByRole('tab').allInnerTexts()
  await menu.click()
  const names = await page.locator(`#${await menu.getAttribute('aria-controls')}`).getByRole('option').allInnerTexts()
  await page.keyboard.press('Escape')
  return names
}
const openSection = async (page, name) => {
  const menu = page.locator('button[aria-label="Record sections"][aria-haspopup="listbox"]')
  if (await menu.isVisible()) {
    await menu.click()
    await page.getByRole('listbox').getByRole('option', { name, exact: true }).click()
  } else await page.getByRole('tab', { name, exact: true }).click()
}
// The person page (clients-people-list.md §2): the CRM record with the person's
// emails and numbers, languages, conversations and history beside it.
const walkPerson = async (page, fixture, provider, width) => {
  const person = `${adminUrl}/comms/customers/${provider}/${fixture.ids.team}/record-1`
  await page.goto(person)
  await page.getByTestId('person-reach').getByText('Not reached yet', { exact: true }).waitFor()
  await page.getByText('No emails or numbers are linked to this person yet.', { exact: true }).waitFor()
  assert.deepEqual((await sectionNames(page)).map((name) => name.trim()), ['Details', 'Affiliations', 'Relationships'],
    'A person nobody has reached showed empty Conversations and History tabs')
  await page.screenshot({ path: join(shots, `${provider}-${width}-person-not-reached.png`), fullPage: true })
  fixture.setLinkedContacts(2)
  await page.reload()
  await page.getByTestId('person-reach').getByText(/^Reached through 1 channel · last active /).waitFor()
  assert.deepEqual((await sectionNames(page)).map((name) => name.trim()),
    ['Details', 'Conversations', 'Affiliations', 'Relationships', 'History'])
  const identities = page.getByRole('list', { name: 'Emails and numbers' })
  await identities.getByText('casey@acme.example', { exact: true }).waitFor()
  await identities.getByText('+447700900123', { exact: true }).waitFor()
  assert.equal(await identities.getByText('Linked to Casey Morgan').count(), 0, 'A row named the page it is on')
  await page.getByRole('heading', { name: 'Languages', exact: true }).waitFor()
  await page.getByText('Casey M. is linked to this person too, and may be the same contact.', { exact: true }).waitFor()
  await page.screenshot({ path: join(shots, `${provider}-${width}-person-linked.png`), fullPage: true })
  await page.getByRole('button', { name: 'Review', exact: true }).click()
  const review = page.getByRole('dialog', { name: 'Merge contacts', exact: true })
  await review.getByText('Casey M.', { exact: true }).first().waitFor()
  await page.screenshot({ path: join(shots, `${provider}-${width}-person-duplicate-review.png`), fullPage: true })
  await page.keyboard.press('Escape')
  await review.waitFor({ state: 'hidden' })
  await openSection(page, 'Conversations')
  await page.getByRole('tabpanel').getByText('Launch checklist').first().waitFor()
  await page.screenshot({ path: join(shots, `${provider}-${width}-person-conversations.png`), fullPage: true })
  await openSection(page, 'History')
  await page.getByRole('tabpanel').getByText('Linked to Casey Morgan', { exact: true }).waitFor()
  assert.equal(new URL(page.url()).searchParams.get('section'), 'history', 'The tab is not in the address')
  fixture.setLinkedContacts(1)
  await page.reload()
  await page.getByRole('tabpanel').getByText('Linked to Casey Morgan', { exact: true }).waitFor()
  assert.equal(await page.getByText(/may be the same contact/).count(), 0, 'One contact was named a duplicate')
  fixture.setLinkedContacts(0)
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
    await page.getByRole('heading', { name: 'Fields', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Add field', exact: true }).click()
    let dialog = page.getByRole('dialog', { name: 'Add field', exact: true })
    await dialog.getByLabel(/^Name\s*\*?$/).fill('Opening notes')
    await dialog.getByText('Technical details', { exact: true }).click()
    await dialog.getByLabel(/^Field key\s*\*?$/).fill('opening_notes')
    const noteType = provider === 'hubspot' ? 'textarea' : 'text'
    await dialog.getByLabel('Type', { exact: true }).selectOption(noteType)
    await page.screenshot({ path: join(shots, `${provider}-${width}-field-definition.png`), fullPage: true })
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByLabel('Fields', { exact: true }).getByText('Opening notes', { exact: true }).waitFor()
    assert.equal(fixture.fields.businesses.find((field) => field.key === 'opening_notes')?.type, noteType)
    const row = page.getByLabel('Fields', { exact: true }).getByRole('listitem').filter({ hasText: 'Opening notes' })
    await row.getByRole('button', { name: 'Edit', exact: true }).click()
    dialog = page.getByRole('dialog', { name: 'Edit', exact: true })
    assert(await dialog.getByLabel('Field key').isDisabled(), 'Saved field key remained editable')
    assert(await dialog.getByLabel('Type').isDisabled(), 'Saved field type remained editable')
    await dialog.getByLabel(/^Name\s*\*?$/).fill('Hours notes')
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByLabel('Fields', { exact: true }).getByText('Hours notes', { exact: true }).waitFor()
    await page.goto(`${adminUrl}/comms/businesses/${provider}/${fixture.ids.team}/record-1`)
    await page.getByText(/^More fields/).click()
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
    await page.getByLabel('Fields', { exact: true }).getByRole('listitem').filter({ hasText: 'Hours notes' })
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
    await dialog.getByLabel(/^Name\s*\*?$/).fill('Preference')
    await dialog.getByText('Technical details', { exact: true }).click()
    await dialog.getByLabel(/^Field key\s*\*?$/).fill('preference')
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByLabel('Fields', { exact: true }).getByText('Preference', { exact: true }).waitFor()
    await page.goto(`${adminUrl}/comms/customers/${provider}/${fixture.ids.team}/record-1`)
    await page.getByText(/^More fields/).click()
    await page.getByLabel('Preference', { exact: true }).fill('Morning calls')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByRole('status').getByText('Saved in the CRM.', { exact: true }).waitFor()
    assert.equal(fixture.records.contacts.values.preference, 'Morning calls')
    await page.screenshot({ path: join(shots, `${provider}-${width}-contact-custom-values.png`), fullPage: true })
    await walkPerson(page, fixture, provider, width)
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
    if (provider === 'hubspot' && width === 1440) {
      await page.goto(`${adminUrl}/comms/businesses`)
      await page.getByRole('button', { name: 'Add business', exact: true }).click()
      dialog = page.getByRole('dialog', { name: 'Add business', exact: true })
      await dialog.getByLabel(/^Name\s*\*?$/).fill('Uncertain workshop')
      fixture.setUncertainCreate(true)
      const beforeCreate = fixture.calls.length
      await dialog.getByRole('button', { name: 'Create business', exact: true }).click()
      await dialog.getByRole('alert').getByText(/The CRM did not confirm the change/).waitFor()
      assert.equal(fixture.calls.length, beforeCreate + 1, 'An uncertain create was automatically retried')
      assert.equal(fixture.records.businesses.displayName, 'Uncertain workshop', 'Fixture did not model an admitted unknown write')
      assert.equal(await dialog.getByRole('status').count(), 0, 'An uncertain create claimed success')
      await page.screenshot({ path: join(shots, 'crm-uncertain-create.png'), fullPage: true })
      await dialog.getByRole('button', { name: 'Close', exact: true }).click()
      fixture.setUncertainCreate(false)
      fixture.setAuthorityFailure(true)
      await page.goto(`${adminUrl}/comms/fields/businesses`)
      await page.getByText(/^CRM fields could not be loaded/).waitFor()
      fixture.setAuthorityFailure(false)
      await page.getByRole('button', { name: 'Retry', exact: true }).click()
      await page.getByRole('button', { name: 'Add field', exact: true }).waitFor()
      // A CRM that cannot be read offers no creation it could not finish.
      fixture.setAuthorityFailure(true)
      await page.goto(`${adminUrl}/comms/businesses`)
      await page.getByRole('heading', { name: 'Businesses', exact: true }).waitFor()
      await page.getByRole('link', { name: /^Uncertain workshop/ }).waitFor()
      assert.equal(await page.getByRole('button', { name: 'Add business', exact: true }).count(), 0,
        'An unreadable CRM offered Add business')
      await page.screenshot({ path: join(shots, 'crm-discovery-failure.png'), fullPage: true })
      fixture.setAuthorityFailure(false)
    }
    assert.deepEqual(errors, [])
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Page overflowed horizontally')
    console.log(`PASS ${provider} at ${width}: business create/edit, fields create/edit/archive, contacts values, the person page, redaction and refusal`)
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
