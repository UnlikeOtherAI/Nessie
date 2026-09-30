import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const output = process.env.PERSONAL_TODOS_EVIDENCE ?? resolve(REPO_ROOT, 'e2e/screenshots/personal-todos')
const admin = await startAdmin()
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  for (const persona of ['personal-assistant', 'agent-designer']) {
    for (const width of [1280, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } })
      const errors = []
      page.on('pageerror', (error) => errors.push(String(error)))
      await page.goto(`${ADMIN_URL}/e2e/personal-todos/index.html?persona=${persona}`)
      await page.getByRole('button', { name: 'New template', exact: true }).click()
      await page.getByRole('textbox', { name: 'Name*', exact: true }).fill('Weekly rehearsal')
      await page.getByRole('textbox', { name: 'Title*', exact: true }).fill('Prepare rehearsal')
      await page.getByRole('textbox', { name: 'Instructions*', exact: true }).fill('Draft the fictional rehearsal note.')
      await page.getByRole('button', { name: 'Create template', exact: true }).click()
      await page.getByRole('heading', { name: 'Weekly rehearsal', exact: true }).waitFor()
      assert.ok(await page.getByText('Only you can see', { exact: false }).isVisible())
      await page.getByRole('button', { name: 'New to-do', exact: true }).click()
      const status = page.getByRole('combobox', { name: 'Status for step 1: Prepare rehearsal', exact: true })
      await status.selectOption('completed')
      await page.getByText('1/1 done', { exact: false }).waitFor()
      assert.equal(await status.inputValue(), 'completed')
      assert.equal(await page.getByText('awaiting approval', { exact: true }).count(), 0)
      assert.equal(await page.getByRole('button', { name: 'Schedule', exact: true }).count(), 0)
      await page.getByRole('button', { name: 'New to-do', exact: true }).click()
      await page.waitForFunction(() => document.querySelectorAll('[aria-label="Status for step 1: Prepare rehearsal"]').length === 2)
      assert.deepEqual(await page.locator('[aria-label="Status for step 1: Prepare rehearsal"]').evaluateAll(
        (elements) => elements.map((element) => element.value)), ['completed', 'pending'])
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no page overflow')
      assert.deepEqual(errors, [])
      await page.screenshot({ path: resolve(output, `${persona}-${width}.png`), fullPage: true })
      await page.close()
    }
  }
  console.log('Private PA and global-agent template creation, progress and reuse pass at desktop and phone widths.')
} finally {
  await browser.close()
  await stopProcess(admin)
}
