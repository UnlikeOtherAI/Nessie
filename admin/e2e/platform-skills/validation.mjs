import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const mode = process.argv.includes('--before') ? 'before' : 'after'
const output = resolve(homedir(), '.nessie', 'testing', 'form-validation-product-secondary', mode, 'platform-skills')
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { height: 900, width } })
    page.setDefaultTimeout(30_000)
    const errors = []
    const categoryWrites = []
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().includes('/api/v1/agents/platform-skills/categories')) categoryWrites.push(request.url())
    })
    await page.goto(`${ADMIN_URL}/e2e/platform-skills/validation.html`)
    await page.getByTestId('skills-validation').waitFor()
    await page.getByRole('button', { name: 'New skill', exact: true }).click()
    const skillDialog = page.getByRole('dialog', { name: 'New skill' })
    const submit = skillDialog.getByRole('button', { name: 'Write instructions' })
    await submit.click()
    if (mode === 'after') {
      await skillDialog.getByText('Required', { exact: true }).first().waitFor()
      assert.equal(await skillDialog.getByLabel('Name').getAttribute('aria-invalid'), 'true')
      assert.equal(await page.getByTestId('skill-save-count').innerText(), '0')
    }
    await page.screenshot({ path: resolve(output, `new-skill-empty-${width}.png`) })
    await skillDialog.getByRole('button', { name: 'Cancel', exact: true }).click()

    await page.getByRole('button', { name: 'Manage categories', exact: true }).click()
    const categoryDialog = page.getByRole('dialog', { name: 'Manage categories' })
    const addCategory = categoryDialog.getByRole('button', { name: 'Add category', exact: true })
    if (mode === 'before') assert.equal(await addCategory.isDisabled(), true, 'the base form silently disables blank categories')
    else {
      await addCategory.click()
      await categoryDialog.getByText('Required', { exact: true }).first().waitFor()
    }
    assert.equal(categoryWrites.length, 0, 'an invalid category is not written')
    await page.screenshot({ path: resolve(output, `new-category-empty-${width}.png`) })
    assert.deepEqual(errors, [])
    await page.close()
  }
  console.log(`Platform Skills ${mode} validation screenshots: ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
