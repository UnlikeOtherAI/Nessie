import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

const mode = process.argv.includes('--before') ? 'before' : 'after'
const output = resolve(process.cwd(), `docs/testing/form-validation-product-secondary/${mode}/triggers`)
process.env.NESSIE_LOG_HISTORY_EVIDENCE_DIR = output

const [{ launchBrowser }, { startAdmin, stopProcess }, { internalEventForm },
  { openDialog, settled, VIEWPORTS }, { socialCommentForm }] = await Promise.all([
  import('../navigation/lib/browser.mjs'),
  import('../navigation/lib/servers.mjs'),
  import('./internal-events-run.mjs'),
  import('./helpers.mjs'),
  import('./social-comments-run.mjs'),
])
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

    await internalEventForm(browser, { name, options })
    await socialCommentForm(browser, { name, options })
  }
  console.log(`Trigger validation ${mode} screenshots: ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
