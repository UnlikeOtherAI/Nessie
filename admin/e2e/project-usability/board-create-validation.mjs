import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const mode = process.argv.includes('--before') ? 'before' : 'after'
const output = resolve(homedir(), '.nessie', 'testing', 'form-validation-product-secondary', mode, 'board-create')
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { height: 900, width } })
    page.setDefaultTimeout(30_000)
    const writes = []
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().includes('/api/v1/tasks/projects/')) writes.push(request.url())
    })
    await page.goto(`${ADMIN_URL}/e2e/project-usability/board-create-validation.html`)
    const dialog = page.getByRole('dialog', { name: 'New board' })
    const name = dialog.getByRole('textbox', { name: 'Name' })
    const submit = dialog.getByRole('button', { name: 'Create board' })
    if (mode === 'before') assert.equal(await submit.isDisabled(), true, 'base silently disables blank board creation')
    else {
      await submit.click()
      await dialog.getByText('Required', { exact: true }).waitFor()
      assert.equal(await name.getAttribute('aria-invalid'), 'true')
    }
    assert.equal(writes.length, 0, 'a blank board is not written')
    await page.screenshot({ path: resolve(output, `empty-${width}.png`) })
    assert.deepEqual(errors, [])
    await page.close()
  }
  console.log(`Board create ${mode} screenshots: ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
