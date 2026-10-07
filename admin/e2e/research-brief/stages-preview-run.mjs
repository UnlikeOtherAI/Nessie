import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const states = ['setup', 'search', 'research', 'summary', 'overlap', 'final', 'completed', 'summary-only', 'failed', 'cancelled']
const shots = resolve(process.env.RESEARCH_CARD_SCREENSHOT_DIR ?? resolve(REPO_ROOT, '.evidence/research-card-preview'))
await mkdir(shots, { recursive: true })
const server = await startAdmin({ reuseExisting: process.env.RESEARCH_CARD_USE_PREVIEW === '1' })
const browser = await launchBrowser()
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 844 } })
    await context.route('**/api/**', (route) => route.fulfill({
      contentType: 'application/json', body: '{"error":{"message":"preview only"}}', status: 404,
    }))
    for (const state of states) {
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
      page.on('response', (response) => {
        if (response.status() >= 400 && !response.url().includes('/api/')) errors.push(`${response.status()} ${response.url()}`)
      })
      await page.goto(`${ADMIN_URL}/e2e/research-brief/index.html?stagePreview=${state}`)
      const card = page.getByTestId('research-stage-preview')
      try {
        await card.waitFor()
      } catch (error) {
        await page.screenshot({ path: resolve(shots, `render-failed-${width}.png`) })
        throw new Error(`Preview did not render: ${errors.join('; ') || await page.locator('body').innerText()}`, { cause: error })
      }
      const rows = card.locator('[data-stage]')
      assert.equal(await rows.count(), state === 'summary-only' ? 4 : 5)
      assert.deepEqual(await rows.evaluateAll((elements) => elements.map((element) => element.dataset.stage)),
        state === 'summary-only' ? ['setup', 'search', 'research', 'summary']
          : ['setup', 'search', 'research', 'summary', 'final_report'])
      assert.equal(await card.locator('[data-state="active"]').count(),
        state === 'overlap' ? 2 : ['completed', 'summary-only', 'failed', 'cancelled'].includes(state) ? 0 : 1)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      if (state === 'final' || state === 'overlap') {
        await card.getByText('Compiling final report', { exact: true }).waitFor()
      }
      await page.screenshot({ path: resolve(shots, `${state}-${width}.png`) })
      if (['final', 'completed', 'summary-only', 'failed', 'cancelled'].includes(state)) {
        await card.getByRole('button', { name: 'Open summary', exact: true }).click()
        const dialog = page.getByRole('dialog', { name: 'Summary' })
        await dialog.getByRole('table').waitFor()
        await page.screenshot({ path: resolve(shots, `summary-open-${state}-${width}.png`) })
        await dialog.getByRole('button', { name: 'Close', exact: true }).click()
        await dialog.waitFor({ state: 'detached' })
      }
      assert.deepEqual(errors, [])
      await page.close()
    }
    const editPage = await context.newPage()
    const editErrors = []
    editPage.on('pageerror', (error) => editErrors.push(error.message))
    await editPage.goto(`${ADMIN_URL}/e2e/research-brief/index.html?documentEditPreview=1`)
    await editPage.getByTestId('document-edit-ready').waitFor({ state: 'attached' })
    await editPage.evaluate(() => window.__documentEdit.start())
    const popup = editPage.getByTestId('document-stream-dialog')
    await popup.waitFor()
    await editPage.evaluate(() => window.__documentEdit.firstEdit())
    await popup.getByText('12 October').waitFor()
    await popup.getByText('Waiting').waitFor()
    assert.equal(await popup.getByTestId('document-stream-open').count(), 0)
    await editPage.evaluate(() => window.__documentEdit.secondEdit())
    await popup.getByText('Waiting').waitFor({ state: 'detached' })
    assert.equal(await popup.getByTestId('document-stream-open').count(), 0)
    await editPage.evaluate(() => window.__documentEdit.finish())
    await popup.getByRole('table').waitFor()
    await popup.getByTestId('document-stream-open').waitFor()
    assert.doesNotMatch(await popup.innerText(), /nothing ready yet|mesStatus/)
    await popup.getByText('Start date:', { exact: true }).waitFor()
    await popup.getByText('Status legend:', { exact: true }).waitFor()
    assert.equal(await popup.getByRole('status', { name: 'Still writing' }).count(), 0)
    assert.ok(await editPage.evaluate(() => window.__documentEdit.calls()) >= 3)
    await editPage.screenshot({ path: resolve(shots, `saved-edit-${width}.png`) })
    await popup.getByRole('button', { name: 'Close', exact: true }).click()
    await popup.waitFor({ state: 'detached' })
    assert.deepEqual(editErrors, [])
    await editPage.close()
    await context.close()
  }
  console.log(`Research card preview: 20 states passed; screenshots ${shots}`)
} finally {
  await browser.close()
  if (process.env.RESEARCH_CARD_KEEP_PREVIEW !== '1') await stopProcess(server)
}
