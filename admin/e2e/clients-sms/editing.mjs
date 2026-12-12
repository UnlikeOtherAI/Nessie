import { selectNumberCountry } from './select-country.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { webkit } from 'playwright-core'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, API_URL } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable } from '../navigation/lib/servers.mjs'
import { startReview } from './preview.mjs'

// Direct fill() focuses through JavaScript and can hide native pointer-focus
// regressions. Enter every answer with a real click followed by keyboard input.
const answers = [
  ['Legal business name', 'business_name', 'Sample company s.r.o.'],
  ['Business registration number', 'business_registration_number', 'DEMO-EDIT'],
  ['Representative’s first name', 'first_name', 'Alex'],
  ['Representative’s last name', 'last_name', 'Example'],
]
const artifacts = resolve(process.env.SMS_SHOTS_DIR ?? '../.artifacts/sms-editing')
await mkdir(artifacts, { recursive: true })
await assertFreshServersAvailable()
const review = await startReview()
let browser
const results = []
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
try {
  browser = process.argv.includes('--webkit') ? await webkit.launch({ headless: true }) : await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 1000 },
      locale: 'en-GB', hasTouch: width === 390, serviceWorkers: 'block' })
    await context.addInitScript(() => {
      localStorage.setItem('nessie.admin.token', 'sms-editing-fixture')
      localStorage.setItem('nessie.product-counts.v1', JSON.stringify({ version: 1, enabled: false, day: '' }))
    })
    const page = await context.newPage()
    page.setDefaultTimeout(20_000)
    page.setDefaultNavigationTimeout(90_000)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    const control = async (body) => {
      const response = await page.request.post(API_URL + '/__sms-review/control', { data: body })
      assert.equal(response.status(), 200)
    }
    const read = async () => (await (await page.request.get(API_URL + '/api/v1/comms/sms-administration/directory')).json()).data
    try {
      await control({ reset: true, scenario: 'empty' })
      await page.goto(ADMIN_URL + '/admin/phone-numbers')
      const add = page.getByRole('button', { name: 'Add number', exact: true })
      await add.waitFor()
      const hideHelp = page.getByTestId('help-rail').getByRole('button', { name: 'Hide help', exact: true })
      if (await hideHelp.isVisible()) await hideHelp.click()
      await add.click()
      const dialog = page.getByRole('dialog', { name: 'Add number', exact: true })
      await selectNumberCountry(page, 'CZ')
      await dialog.getByRole('button', { name: 'Next', exact: true }).click()
      const field = (label) => dialog.getByLabel(label, { exact: false })
      for (const [label, , value] of answers) {
        await field(label).click()
        await page.keyboard.type(value, { delay: 35 })
        assert.equal(await field(label).inputValue(), value, label + ' accepts native pointer focus and typing')
        assert.equal(await field(label).evaluate((element) => document.activeElement === element), true)
      }
      const saved = dialog.getByText('Draft saved automatically.', { exact: true })
      await saved.waitFor()
      const id = new URL(page.url()).searchParams.get('application')
      assert.ok(id)
      const application = () => read().then((directory) => directory.applications.find((row) => row.id === id))
      for (const [, key, value] of answers) assert.equal((await application()).fields[key], value)

      await field('Legal business name').click()
      await page.keyboard.press('Tab')
      assert.equal(await field('Business registration number').evaluate((element) => document.activeElement === element), true)
      await page.keyboard.press('Shift+Tab')
      assert.equal(await field('Legal business name').evaluate((element) => document.activeElement === element), true)
      await page.route('**/api/v1/comms/sms-administration/applications/*/draft', (route) => route.fulfill({ status: 503,
        contentType: 'application/json', body: JSON.stringify({ error: {
          code: 'SMS_REVIEW', message: 'Sample draft save unavailable.',
        } }) }), { times: 1 })
      await page.keyboard.press('End')
      await page.keyboard.type(' revised')
      await dialog.getByRole('button', { name: 'Retry saving', exact: true }).waitFor()
      await field('Representative’s first name').click()
      await page.keyboard.press('End')
      await page.keyboard.type('andra')
      assert.equal(await field('Representative’s first name').inputValue(), 'Alexandra', 'fields remain editable after a failed save')
      await saved.waitFor()
      assert.equal((await application()).fields.business_name, answers[0][2] + ' revised')
      assert.equal((await application()).fields.first_name, 'Alexandra')

      const identity = dialog.getByRole('group', { name: 'Government-issued ID or Passport', exact: true })
      await identity.getByLabel('Document type', { exact: true }).selectOption('passport')
      await identity.getByLabel('Upload Government-issued ID or Passport', { exact: true }).setInputFiles({
        name: 'sample-passport.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF'),
      })
      await identity.getByRole('button', { name: 'Upload', exact: true }).click()
      await identity.getByRole('button', { name: 'Replace', exact: true }).waitFor()
      assert.equal((await application()).documentIds.length, 1)
      await page.screenshot({ path: resolve(artifacts, 'edited-' + width + '.png'), fullPage: true })
      await page.reload()
      await saved.waitFor()
      assert.equal(await field('Legal business name').inputValue(), answers[0][2] + ' revised')
      assert.equal(await field('Representative’s first name').inputValue(), 'Alexandra')
      await identity.getByText('sample-passport.pdf', { exact: true }).waitFor()
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      await add.click()
      await selectNumberCountry(page, 'CZ')
      await dialog.getByRole('button', { name: 'Next', exact: true }).click()
      await field('Representative’s last name').click()
      await page.keyboard.press('End')
      await page.keyboard.type(' Jr')
      assert.equal(await field('Representative’s last name').inputValue(), 'Example Jr', 'resumed forms retain pointer editing')
      assert.deepEqual(errors, [])
      results.push({ width, outcome: 'PASS' })
      console.log('PASS SMS pointer editing, draft recovery, document selection and resume at ' + width + 'px')
    } catch (error) {
      await page.screenshot({ path: resolve(artifacts, 'failure-' + width + '.png'), fullPage: true })
      results.push({ width, outcome: 'FAIL', error: String(error), errors })
      throw error
    } finally { await context.close() }
  }
} finally {
  await writeFile(resolve(artifacts, 'results.json'), JSON.stringify({ revision, results }, null, 2))
  await browser?.close()
  await review.close()
}
