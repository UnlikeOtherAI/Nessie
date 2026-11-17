import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'
import { createProfileFixture } from './profile-fixture.mjs'
import { createCommsPage } from '../comms/page.mjs'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'

const shots = process.env.CRM_DEFINITION_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'crm-definition-validation')
const expectInline = process.env.FORM_VALIDATION_EXPECT_INLINE !== '0'
const widths = [1280, 390]

const run = async (browser, width) => {
  const fixture = createProfileFixture('deepcrm')
  const { context, page } = await createCommsPage(browser, fixture, width, 960)
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
  const shot = async (name) => {
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      `CRM definition dialog overflowed at ${width}px: ${name}`)
    await page.screenshot({ path: join(shots, name), fullPage: true })
  }
  try {
    await page.goto(`${adminUrl}/comms/profile-model/deepcrm/${fixture.ids.team}`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'New record type', exact: true }).click()
    let dialog = page.getByRole('dialog')
    const objectWriteCount = fixture.writes.length
    await dialog.getByRole('button', { name: 'New record type', exact: true }).click()
    const singular = dialog.getByLabel(/^Singular name\s*\*?$/)
    if (expectInline) {
      assert.equal(await singular.getAttribute('aria-invalid'), 'true', 'An empty object singular name had no inline error')
      await dialog.getByText('Required', { exact: true }).first().waitFor()
    }
    assert.equal(fixture.writes.length, objectWriteCount, 'An invalid object definition reached the CRM fixture')
    await shot(`deepcrm-${width}-object-definition-required.png`)

    await singular.fill('Vehicle')
    await dialog.getByLabel(/^Plural name\s*\*?$/).fill('Vehicles')
    await dialog.getByLabel(/^Record type key\s*\*?$/).fill('vehicle')
    await dialog.getByLabel(/^Description\s*\*?$/).fill('Vehicles operated for clients')
    await dialog.getByRole('button', { name: 'New record type', exact: true }).click()
    await dialog.getByText('Create the Vehicles record type?', { exact: true }).waitFor()
    await dialog.getByRole('button', { name: 'Confirm', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    await page.getByRole('heading', { name: 'Vehicles', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Create record', exact: true }).first().click()
    dialog = page.getByRole('dialog')
    await dialog.getByLabel(/^Name\s*\*?$/).fill('Harbour van')
    await dialog.getByRole('button', { name: 'Create record', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    await page.getByRole('heading', { name: 'Harbour van', exact: true }).waitFor()
    const fieldsLink = page.getByRole('link', { name: 'Fields', exact: true }).filter({ visible: true }).first()
    const moreActions = page.getByRole('button', { name: 'More page actions', exact: true }).filter({ visible: true }).first()
    await fieldsLink.or(moreActions).first().waitFor()
    if (await fieldsLink.isVisible()) await fieldsLink.click()
    else {
      await moreActions.click()
      await page.getByRole('menuitem', { name: 'Fields', exact: true }).click()
    }
    await page.getByRole('heading', { name: 'Fields', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Add field', exact: true }).click()
    dialog = page.getByRole('dialog')
    await dialog.getByLabel(/^Name\s*\*?$/).fill('Payload')
    await dialog.getByLabel('Type', { exact: true }).selectOption('json')
    await dialog.getByRole('button', { name: 'Add property', exact: true }).click()
    const propertyKey = dialog.getByLabel('Property key', { exact: true })
    const propertyTitle = dialog.getByLabel('Property label', { exact: true })
    const fieldWriteCount = fixture.writes.length

    await propertyKey.fill('1-invalid')
    await propertyTitle.fill('External reference')
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    if (expectInline) {
      assert.equal(await propertyKey.getAttribute('aria-invalid'), 'true', 'Invalid JSON key lacked aria-invalid')
      assert.notEqual(await propertyTitle.getAttribute('aria-invalid'), 'true')
      const errorId = await propertyKey.getAttribute('aria-describedby')
      assert.ok(errorId, 'Invalid JSON key was not associated with its inline error')
      assert.match(await dialog.locator(`[id="${errorId}"]`).textContent(), /Check the field key/)
    }
    assert.equal(fixture.writes.length, fieldWriteCount, 'An invalid JSON key reached the CRM fixture')
    await shot(`deepcrm-${width}-json-property-key-invalid.png`)

    await propertyKey.fill('external_reference')
    await propertyTitle.fill('')
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    if (expectInline) {
      assert.equal(await propertyTitle.getAttribute('aria-invalid'), 'true', 'Missing JSON property label lacked aria-invalid')
      await dialog.getByText('Required', { exact: true }).first().waitFor()
    }
    assert.equal(fixture.writes.length, fieldWriteCount, 'A JSON property without a label reached the CRM fixture')
    await shot(`deepcrm-${width}-json-property-label-required.png`)
    assert.deepEqual(errors, [])
    console.log(`PASS DeepCRM definition validation at ${width}px: object required, JSON key and label; invalid attempts did not write`)
  } catch (error) {
    console.error(JSON.stringify({ url: page.url(), body: await page.locator('body').innerText().catch(() => ''), errors }))
    await page.screenshot({ path: join(shots, `deepcrm-${width}-failure.png`), fullPage: true }).catch(() => {})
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
  await warmAdmin(browser, '/comms/profile-model/deepcrm')
  for (const width of widths) await run(browser, width)
} finally {
  await browser.close()
  await admin.stop()
}
