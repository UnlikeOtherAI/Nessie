#!/usr/bin/env node
// A current, narrow browser journey for the person-to-business relationship.
// Provider writes are intercepted by the existing CRM profile fixture.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'

import { createCommsPage } from '../comms/page.mjs'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { createProfileFixture } from './profile-fixture.mjs'

const shots = process.env.CRM_AFFILIATION_SHOTS_DIR
  || join(homedir(), '.nessie', 'testing', 'clients-identity-affiliation')
const expectInlineValidation = process.env.FORM_VALIDATION_EXPECT_INLINE !== '0'
const capture = async (page, name) => {
  await page.waitForTimeout(350)
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    `Affiliation view overflowed horizontally: ${name}`)
  await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true })
}
const section = async (page, name) => {
  const tab = page.getByRole('tab', { name, exact: true })
  const menu = page.getByRole('button', { name: 'Record sections', exact: true })
  await tab.or(menu).first().waitFor()
  if (await menu.isVisible()) {
    await menu.click()
    await page.getByRole('option', { name, exact: true }).click()
  } else await tab.click()
}

const walk = async (browser, provider, width) => {
  const fixture = createProfileFixture(provider)
  const { context, page } = await createCommsPage(browser, fixture, width, 844)
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  const recordPath = (role, id) => `${adminUrl}/comms/records/${provider}/${fixture.ids.team}`
    + `/${fixture.objects[role]}/${id}`
  const personLabel = 'Casey Morgan'
  const label = 'Casey M.'
  try {
    await page.goto(recordPath('person', 'person-1'), { waitUntil: 'domcontentloaded' })
    await section(page, 'Affiliations')
    await page.getByText('No positions recorded yet.', { exact: false }).waitFor()
    await capture(page, `${provider}-${width}-person-empty`)

    await page.goto(recordPath('business', 'second-business'), { waitUntil: 'domcontentloaded' })
    await section(page, 'People')
    await page.getByRole('button', { name: 'Add affiliation', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Add affiliation' })
    const person = dialog.getByRole('group', { name: /^Person\s*\*?$/ })
    await person.getByRole('button', { name: 'Choose a record', exact: true }).click()
    await person.getByRole('button', { name: personLabel, exact: true }).click()
    const name = dialog.getByLabel(/^Name\s*\*?$/)
    assert.equal(await name.inputValue(), personLabel,
      'The editable affiliation name should start with the person, without the business')
    await capture(page, `${provider}-${width}-affiliation-default`)
    await name.fill(label)
    await dialog.getByLabel('Role', { exact: true }).fill('Operations manager')
    await dialog.getByLabel('Job title', { exact: true }).fill('Director')
    await dialog.getByLabel('Start date', { exact: true }).fill('2024-01-01')
    await capture(page, `${provider}-${width}-affiliation-review`)
    if (width === 390) {
      await dialog.getByRole('button', { name: 'Add affiliation', exact: true }).scrollIntoViewIfNeeded()
      await capture(page, `${provider}-${width}-affiliation-submit`)
    }
    await dialog.getByRole('button', { name: 'Add affiliation', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    await page.getByRole('heading', { name: label, exact: true }).waitFor()

    const affiliations = fixture.records.get(fixture.objects.affiliation)
    const created = [...affiliations.values()].find((record) => record.displayName === label)
    assert(created, 'The affiliation record was not created')
    assert.equal(created.values.person.recordId, 'person-1')
    assert.equal(created.values.name, label)
    assert.equal(fixture.records.get(fixture.objects.person).get('person-1').displayName, personLabel,
      'Editing the affiliation label must not silently rename the linked person')
    assert.equal(created.values.business.recordId, 'second-business')
    assert.equal(created.values.role, 'Operations manager')
    assert.equal(created.values.title, 'Director')
    assert.equal(created.values.start_date, '2024-01-01')
    await page.goto(recordPath('business', 'second-business'))
    await section(page, 'People')
    await page.getByRole('link', { name: new RegExp(`^${label}`) }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Unlink', exact: true }).count(), 0,
      'A dated position must not expose the generic unlink action')
    assert.equal(await page.getByRole('button', { name: 'Choose a record', exact: true }).count(), 0,
      'A new position starts with Add affiliation, not an unreviewed relation link')
    await capture(page, `${provider}-${width}-business-people`)

    fixture.add('location', 'office-1', { name: 'London office' })
    const personRef = { objectId: fixture.objects.person, recordId: 'person-1', displayName: personLabel }
    const businessRef = { objectId: fixture.objects.business, recordId: 'second-business',
      displayName: 'Harbour Holdings' }
    fixture.add('affiliation', 'current-adviser', { name: 'Concurrent adviser', person: personRef,
      business: businessRef, location: { objectId: fixture.objects.location, recordId: 'office-1',
        displayName: 'London office' }, title: 'Adviser', role: 'Board advice', start_date: '2025-01-01' })
    fixture.add('affiliation', 'past-manager', { name: 'Former manager', person: personRef,
      business: businessRef, title: 'Manager', role: 'Operations', start_date: '2020-01-01',
      end_date: '2022-12-31' })
    await page.goto(recordPath('affiliation', 'current-adviser'))
    const endDate = page.getByLabel('End date').first()
    await endDate.fill('2024-01-01')
    await page.getByRole('button', { name: 'End affiliation', exact: true }).click()
    if (expectInlineValidation) {
      assert.equal(await endDate.getAttribute('aria-invalid'), 'true', 'An end date before the start had no inline error')
      await page.getByRole('alert').getByText('End date must be on or after the start date.', { exact: true }).waitFor()
    } else {
      assert.equal(await endDate.evaluate((input) => input.validity.rangeUnderflow), true,
        'The base date control did not expose the native lower-bound error')
    }
    await capture(page, `${provider}-${width}-affiliation-end-before-start`)
    await page.goto(recordPath('person', 'person-1'))
    await section(page, 'Affiliations')
    const current = page.getByRole('region', { name: 'Current positions' })
    const past = page.getByRole('region', { name: 'Past positions' })
    await current.getByRole('link', { name: new RegExp(`^${label}`) }).waitFor()
    await current.getByRole('link', { name: /^Concurrent adviser/ }).waitFor()
    await past.getByRole('link', { name: /^Former manager/ }).waitFor()
    await current.getByText('London office', { exact: false }).waitFor()
    await current.getByText('Title: Director', { exact: false }).waitFor()
    await past.getByText('Role: Operations', { exact: false }).waitFor()
    if (width === 390) assert(await page.locator('.finder-row-sub').evaluateAll((nodes) =>
      nodes.every((node) => node.scrollWidth <= node.clientWidth + 1)),
    'A phone position clipped its role or dates')
    await capture(page, `${provider}-${width}-person-affiliations`)
    assert.deepEqual(errors, [])
    console.log(`PASS ${provider} ${width}: business People and person Affiliations show ${label}`)
  } catch (error) {
    await page.screenshot({ path: join(shots, `${provider}-${width}-failure.png`), fullPage: true })
      .catch(() => undefined)
    console.error(JSON.stringify({ url: page.url(), body: await page.locator('body').innerText(), errors }))
    throw error
  } finally {
    await context.close()
  }
}

await mkdir(shots, { recursive: true })
const admin = await startAdmin()
const browser = withShellBoot(await chromium.launch(
  { headless: true, executablePath: process.env.CHROMIUM_PATH || undefined }))
try {
  await warmAdmin(browser, '/comms/businesses')
  for (const provider of ['hubspot', 'deepcrm']) {
    for (const width of [1280, 390]) await walk(browser, provider, width)
  }
} finally {
  await browser.close()
  await admin.stop()
}
