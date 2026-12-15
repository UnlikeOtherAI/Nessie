import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

const mode = process.argv.includes('--before') ? 'before' : 'after'
const output = resolve(homedir(), '.nessie', 'testing', 'form-validation-product-secondary', mode, 'triggers')
process.env.NESSIE_LOG_HISTORY_EVIDENCE_DIR = output

const [{ launchBrowser }, { startAdmin, stopProcess }, { documentForm }, { internalEventForm },
  { openDialog, settled, VIEWPORTS }, { socialCommentForm }] = await Promise.all([
  import('../navigation/lib/browser.mjs'),
  import('../navigation/lib/servers.mjs'),
  import('./documents-run.mjs'),
  import('./internal-events-run.mjs'),
  import('./helpers.mjs'),
  import('./social-comments-run.mjs'),
])

const ticketRefusal = async (browser, { name, options }) => {
  const width = options.viewport.width
  const { context, dialog, errors, page } = await openDialog(browser, options, 'ticket')
  await dialog.getByText('Ticket change', { exact: true }).click()
  await dialog.locator('#ticket-trigger-board option', { hasText: 'Engineering' }).waitFor({ state: 'attached' })
  await dialog.getByRole('checkbox', { name: 'Bug', exact: true }).check()
  await dialog.getByLabel('Trigger name').fill('Start work from In progress')
  await dialog.getByRole('checkbox', { name: 'Review' }).first().check()
  await dialog.locator('#ticket-instructions-general').fill('Read the ticket and comment a plan on it.')
  await dialog.getByRole('button', { name: 'Create trigger', exact: true }).click()
  const refusal = dialog.locator('[data-field-error="pickup"]')
  await refusal.waitFor()
  assert.match(await refusal.innerText(), /column "Review" is already a start-work column/)
  if (mode === 'after') {
    assert.equal(await dialog.locator('fieldset[aria-describedby="pickup-error"]').getAttribute('aria-invalid'), 'true')
  }
  await refusal.scrollIntoViewIfNeeded()
  await settled(page)
  await page.screenshot({ path: resolve(output, `ticket-refused-${width}.png`) })
  assert.equal((await page.evaluate(() => window.__agentTriggersFixture)).posted.length, 1,
    `${name}: one refused request and no accepted create`)
  assert.deepEqual(errors, [])
  await context.close()
}

const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  for (const { name, options } of VIEWPORTS) {
    const width = options.viewport.width
    const { context, dialog, errors, page } = await openDialog(browser, options, 'create')
    await dialog.getByRole('button', { name: 'Create trigger', exact: true }).click()
    const nameField = dialog.getByLabel('Trigger name')
    if (mode === 'before') {
      await dialog.getByText('Trigger name is required.', { exact: true }).waitFor()
      assert.equal(await nameField.evaluate((field) => field.validity.valid), true,
        `${name}: the base handles blank name without browser-native blocking`)
    } else {
      await dialog.locator('#trigger-name-error').waitFor()
      assert.equal(await nameField.getAttribute('aria-invalid'), 'true')
    }
    await nameField.scrollIntoViewIfNeeded()
    await settled(page)
    await page.screenshot({ path: resolve(output, `name-empty-${width}.png`) })
    assert.deepEqual((await page.evaluate(() => window.__agentTriggersFixture)).posted, [])
    assert.deepEqual(errors, [])
    await context.close()

    await documentForm(browser, { name, options })
    await internalEventForm(browser, { name, options })
    await ticketRefusal(browser, { name, options })
    await socialCommentForm(browser, { name, options })
  }
  console.log(`Trigger validation ${mode} screenshots: ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
