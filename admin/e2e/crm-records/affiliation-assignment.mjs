#!/usr/bin/env node
// A current, narrow browser journey for the person-to-business relationship.
// Provider writes are intercepted by the existing CRM profile fixture.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

import { createCommsPage } from '../comms/page.mjs'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { createProfileFixture } from './profile-fixture.mjs'

const shots = process.env.CRM_AFFILIATION_SHOTS_DIR
  || join(homedir(), '.nessie', 'testing', 'clients-identity-affiliation')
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
  const label = 'Casey Morgan at Harbour Holdings'
  try {
    await page.goto(recordPath('business', 'second-business'), { waitUntil: 'domcontentloaded' })
    await section(page, 'People')
    await page.getByRole('button', { name: 'Add affiliation', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel(/^Name\s*\*?$/).fill(label)
    const person = dialog.getByRole('group', { name: /^Person\s*\*?$/ })
    await person.getByRole('button', { name: 'Choose a record', exact: true }).click()
    await person.getByRole('button', { name: 'Casey Morgan', exact: true }).click()
    await dialog.getByLabel('Role', { exact: true }).fill('Operations manager')
    await capture(page, `${provider}-${width}-affiliation-review`)
    await dialog.getByRole('button', { name: 'Create record', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    await page.getByRole('heading', { name: label, exact: true }).waitFor()

    const affiliations = fixture.records.get(fixture.objects.affiliation)
    const created = [...affiliations.values()].find((record) => record.displayName === label)
    assert(created, 'The affiliation record was not created')
    assert.equal(created.values.person.recordId, 'person-1')
    assert.equal(created.values.business.recordId, 'second-business')
    assert.equal(created.values.role, 'Operations manager')
    await page.goto(recordPath('business', 'second-business'))
    await section(page, 'People')
    await page.getByRole('link', { name: new RegExp(`^${label}`) }).waitFor()
    await capture(page, `${provider}-${width}-business-people`)

    await page.goto(recordPath('person', 'person-1'))
    await section(page, 'Affiliations')
    await page.getByRole('link', { name: new RegExp(`^${label}`) }).waitFor()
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
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
try {
  await warmAdmin(browser, '/comms/businesses')
  for (const provider of ['hubspot', 'deepcrm']) {
    for (const width of [1280, 390]) await walk(browser, provider, width)
  }
} finally {
  await browser.close()
  await admin.stop()
}
