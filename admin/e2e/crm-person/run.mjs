import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { createCommsPage } from '../comms/page.mjs'
import { createPersonFixture } from './fixtures.mjs'
import { verifyContactRecovery } from './contact-recovery.mjs'
import { captureDoorways } from './screens.mjs'
import { settled } from '../deepcrm-tools/helpers.mjs'

process.env.NESSIE_CRM_PERSON_E2E_FIXTURE = '1'
process.env.NESSIE_DEEPCRM_TOOLS_E2E_FIXTURE = '1'

const before = process.env.CRM_PERSON_BEFORE === '1'
const shots = resolve(process.env.CRM_PERSON_SHOTS_DIR ?? '../tmp/crm-person/screenshots')
const section = async (page, name) => {
  const tab = page.getByRole('tab', { name, exact: true })
  await tab.or(page.getByRole('button', { name: 'Record sections', exact: true })).waitFor()
  if (await tab.isVisible()) return tab.click()
  await page.getByRole('button', { name: 'Record sections', exact: true }).click()
  await page.getByRole('option', { name, exact: true }).click()
}
const evidence = []
let activePage = null
const widths = (process.env.CRM_PERSON_WIDTHS ?? '1280,390').split(',').map(Number)
await mkdir(shots, { recursive: true })
const admin = await startAdmin()
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
try {
  await warmAdmin(browser, '/comms/customers')
  for (const width of widths) {
    const fixture = createPersonFixture()
    const { page, context } = await createCommsPage(browser, fixture, width, 900)
    activePage = page
    const errors = []
    page.on('pageerror', error => { errors.push(String(error)); console.error('PAGE ERROR', String(error)) })
    const person = `${adminUrl}/comms/customers/deepcrm/${fixture.ids.team}/record-1`
    const take = async name => {
      await settled(page)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false,
        `${width} ${name}: no horizontal overflow`)
      await page.screenshot({ path: resolve(shots, `${before ? 'before' : 'after'}-${width}-${name}.png`), fullPage: true })
      evidence.push({ width, name, url: page.url() })
      console.log(`Captured ${width} ${name}`)
    }
    await page.goto(person)
    await page.getByRole('heading', { name: 'Casey Morgan', exact: true }).waitFor()
    if (before) {
      await page.getByLabel('Job title', { exact: true }).waitFor()
      await take('person')
      await take('person-details')
      await section(page, 'Relationships')
      await page.getByRole('combobox', { name: 'Relationship', exact: true }).selectOption('employment:from')
      await page.getByRole('link', { name: 'Harbour Workshop', exact: true }).waitFor()
      await take('relationships')
      await context.close()
      continue
    }
    await page.getByRole('heading', { name: 'Follow-ups', exact: true }).waitFor()
    await page.getByRole('heading', { name: 'A useful introduction', exact: true }).waitFor()
    await page.getByRole('link', { name: 'works at Harbour Workshop', exact: true }).waitFor()
    assert.equal(await page.getByRole('link', { name: 'Client profile setup', exact: true }).count(), 0)
    await take('person')
    if (width === 390) {
      await page.getByRole('button', { name: 'Manage relationships', exact: true }).scrollIntoViewIfNeeded()
      await take('person-relationships')
    }
    await page.getByRole('link', { name: 'works at Harbour Workshop', exact: true }).click()
    await page.getByRole('heading', { name: 'Harbour Workshop', exact: true }).waitFor()
    await page.goto(person)
    await section(page, 'Details')
    await page.getByLabel('Job title', { exact: true }).waitFor()
    assert.equal(await page.getByRole('link', { name: 'Open record directory', exact: true }).count(), 0)
    await take('person-details')
    await section(page, 'Overview')
    await page.getByRole('button', { name: 'Manage relationships', exact: true }).click()
    await page.getByRole('button', { name: 'Unlink', exact: true }).click()
    await page.getByText('No related records.', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Choose a record', exact: true }).click()
    await page.getByRole('button', { name: 'Harbour Workshop', exact: true }).click()
    await page.getByRole('button', { name: 'Link record', exact: true }).click()
    await page.getByRole('button', { name: 'Unlink', exact: true }).waitFor()
    await take('relationships')
    await section(page, 'Overview')
    await page.getByRole('link', { name: 'works at Harbour Workshop', exact: true }).waitFor()
    await page.getByRole('link', { name: 'Add note', exact: true }).click()
    await page.getByLabel('Title', { exact: true }).fill('Send the agenda first')
    await page.getByLabel('Notes', { exact: true }).fill('Casey asked for the agenda before our next meeting.')
    await page.getByLabel('Type', { exact: true }).selectOption('call')
    await page.getByLabel('When it happened', { exact: true }).fill('')
    await page.getByLabel('Type', { exact: true }).selectOption('note')
    await page.waitForFunction(() => [...document.querySelectorAll('button')].some(
      button => button.textContent?.trim() === 'Save note' && !button.disabled))
    await take('note-form')
    fixture.setRefuseWrite(true)
    await page.getByRole('button', { name: 'Save note', exact: true }).click()
    await page.getByRole('alert').waitFor()
    assert.equal(await page.getByLabel('Title', { exact: true }).inputValue(), 'Send the agenda first')
    await take('note-retry')
    fixture.setRefuseWrite(false)
    fixture.setConfirmation(true)
    await page.getByRole('button', { name: 'Save note', exact: true }).click()
    await page.getByText('Confirm this note for the shared team record.', { exact: true }).waitFor()
    await take('note-confirmation')
    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await page.getByRole('heading', { name: 'Send the agenda first', exact: true }).waitFor()
    fixture.setConfirmation(false)
    await page.getByRole('button', { name: 'Log interaction', exact: true }).click()
    await page.getByLabel('Title', { exact: true }).fill('Agreed the next meeting')
    await page.getByLabel('Notes', { exact: true }).fill('A short call to confirm the agenda.')
    await page.getByLabel('When it happened', { exact: true }).fill('2026-11-04T11:30')
    await take('interaction-form')
    await page.getByRole('button', { name: 'Save interaction', exact: true }).click()
    await page.getByRole('heading', { name: 'Agreed the next meeting', exact: true }).waitFor()
    await page.reload()
    await page.getByRole('heading', { name: 'Agreed the next meeting', exact: true }).waitFor()
    await take('timeline')
    await section(page, 'Overview')
    await page.getByRole('link', { name: 'Add follow-up', exact: true }).click()
    await page.getByLabel('Next step', { exact: true }).fill('Send Casey the agenda')
    await page.getByLabel('New date', { exact: true }).fill('2027-11-05T10:00')
    await page.getByRole('button', { name: 'Add next step', exact: true }).click()
    await page.getByRole('heading', { name: 'Send Casey the agenda', exact: true }).waitFor()
    assert.equal(fixture.items.at(-1).task.remindAt, fixture.items.at(-1).task.dueDate)
    await page.getByRole('button', { name: 'Mark done', exact: true }).click()
    await page.getByText('Completed', { exact: true }).first().waitFor()
    await page.goto(person)
    await page.getByRole('heading', { name: 'Follow-ups', exact: true }).waitFor()
    assert.equal(await page.getByRole('link', { name: /Send Casey the agenda/ }).count(), 0)
    fixture.setUnavailable(true)
    await page.reload()
    await page.getByText('The timeline could not be loaded. Retry', { exact: true }).waitFor()
    await take('read-retry')
    fixture.setUnavailable(false)
    await page.locator('section').filter({ has: page.getByRole('heading', { name: 'Latest note or interaction', exact: true }) }).getByRole('button', { name: 'Retry' }).click()
    await page.getByRole('heading', { name: 'Send the agenda first', exact: true }).waitFor()
    fixture.entries.splice(0); fixture.items.splice(0); fixture.relationships.splice(0)
    await page.reload()
    await page.getByText('No open follow-ups.', { exact: true }).waitFor()
    await page.getByText('No relationships linked yet.', { exact: true }).waitFor()
    await take('empty-overview')
    await page.getByRole('button', { name: 'Open timeline', exact: true }).click()
    await page.getByText('No notes or interactions recorded yet.', { exact: true }).waitFor()
    await take('empty-timeline')
    await verifyContactRecovery({ page, fixture, person, section })
    assert.deepEqual(errors, [])
    await context.close()
  }
  for (const width of widths) {
    const fixture = createPersonFixture()
    const { page, context } = await createCommsPage(browser, fixture, width, 900)
    activePage = page
    page.setDefaultTimeout(60_000)
    page.on('pageerror', error => console.error('PAGE ERROR', String(error)))
    const take = async name => {
      await settled(page)
      await page.screenshot({ path: resolve(shots, `${before ? 'before' : 'after'}-${width}-${name}.png`), fullPage: true })
      evidence.push({ width, name, url: page.url() })
      console.log(`Captured ${width} ${name}`)
    }
    await captureDoorways({ page, fixture, adminUrl, before, take })
    await context.close()
  }
  await writeFile(resolve(shots, 'evidence.json'), JSON.stringify({
    revision: process.env.CRM_PERSON_SOURCE_REVISION ?? 'unrecorded', before, evidence,
  }, null, 2))
} catch (error) {
  if (activePage && !activePage.isClosed()) {
    await activePage.screenshot({ path: resolve(shots, 'failure.png'), fullPage: true })
    console.error(JSON.stringify({ url: activePage.url(), body: await activePage.locator('body').innerText() }))
  }
  throw error
} finally {
  await browser.close()
  await admin.stop()
}
