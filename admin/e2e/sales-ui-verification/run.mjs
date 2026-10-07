import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'

const screenshots = resolve(REPO_ROOT, 'e2e/screenshots/sales-ui-verification')
const browser = await launchBrowser()
const context = await browser.newContext({ viewport: { height: 1100, width: 1280 } })
const page = await context.newPage()
const errors = []
page.on('pageerror', (error) => errors.push(String(error)))
try {
  await page.goto(`${ADMIN_URL}/e2e/sales-ui-verification/index.html`)
  await page.waitForTimeout(800)
  assert.deepEqual(errors, [], errors.join(' | '))
  const title = page.getByLabel('Title')
  await title.evaluate((input) => { input.dataset.fixtureIdentity = 'step-title'; return null })
  await title.click()
  await title.pressSequentially('Verify the business and venue')
  assert.equal(await title.evaluate((input) => document.activeElement === input && input.dataset.fixtureIdentity === 'step-title'), true, 'step title keeps focus and its DOM node')
  assert.equal(await title.inputValue(), 'Verify the business and venue')
  const name = page.getByLabel('Name').first()
  await name.fill('Venue research lead')
  // New agent's Assistant and Advanced tabs keep their `create` and `configure` addresses.
  await page.getByRole('tab', { exact: true, name: 'Assistant' }).click()
  assert.equal(await page.getByTestId('designer-mode').textContent(), 'create')
  await page.getByRole('tab', { exact: true, name: 'Advanced' }).click()
  assert.equal(await name.inputValue(), 'Venue research lead', 'New agent keeps the unsent draft across its modes')
  await page.getByRole('tab', { exact: true, name: 'Assistant' }).click()
  await mkdir(screenshots, { recursive: true })
  await page.screenshot({ fullPage: true, path: resolve(screenshots, 'designer-tabs.png') })
  await page.getByLabel('Checklist title').fill('Venue research')
  await page.getByRole('button', { name: 'Create checklist' }).click()
  await page.getByLabel('New step').fill('Confirm venue')
  await page.getByRole('button', { name: 'Add step' }).click()
  await page.getByLabel('Result for Confirm venue').fill('Venue is available at 10:00.')
  await page.getByRole('button', { name: 'Save result' }).click()
  await page.getByText('Saved.', { exact: true }).waitFor()
  assert.equal(
    await page.getByLabel('Result for Confirm venue').inputValue(),
    'Venue is available at 10:00.',
    'saved result remains visible from the checklist',
  )
  assert.equal(
    await page.evaluate(() => localStorage.getItem('draft:task-checklist-step:task-sales:step-1')),
    null,
    'saved result clears its local draft',
  )
  await page.screenshot({ fullPage: true, path: resolve(screenshots, 'task-checklist.png') })
  assert.equal(await page.getByTestId('google-scope-grant').getAttribute('href'), '/settings/google')
  await page.goto(`${ADMIN_URL}/e2e/sales-ui-verification/index.html?view=calendar`)
  await page.getByRole('button', { name: 'Grant all permissions' }).waitFor()
  for (const checkbox of await page.getByRole('checkbox').all()) await checkbox.uncheck()
  await page.getByLabel('See when you are free').check()
  await page.getByLabel('Manage calendar events').check()
  await page.getByLabel('Create Google Meet links').check()
  await page.screenshot({ fullPage: true, path: resolve(screenshots, 'calendar-capabilities.png') })
  await page.getByRole('button', { name: 'Grant selected permissions' }).click()
  await page.waitForTimeout(50)
  const calendarRequest = await page.evaluate(() => window.name)
  assert.match(calendarRequest, /calendar\.freebusy/)
  assert.match(calendarRequest, /calendar\.write/)
  assert.match(calendarRequest, /meet\.create/)
  assert.doesNotMatch(calendarRequest, /gmail/)
  await page.goto(`${ADMIN_URL}/e2e/sales-ui-verification/index.html?view=dialog`)
  await page.getByRole('heading', { name: 'Task details' }).waitFor()
  await page.waitForTimeout(300)
  await page.getByRole('tab', { name: 'Checklist', exact: true }).click()
  await page.getByText('This task has no checklist yet.').waitFor()
  assert.match(page.url(), /taskTab=checklist/)
  await page.reload()
  await page.getByText('This task has no checklist yet.').waitFor()
  await page.screenshot({ fullPage: true, path: resolve(screenshots, 'task-details.png') })
  assert.deepEqual(errors, [], errors.join(' | '))
  console.log(`sales UI verification passed: ${screenshots}`)
} finally {
  await context.close()
  await browser.close()
}
