import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { checkArticleRetry, checkEditedArticle, checkVisibility } from './editor.mjs'

const output = resolve(process.env.NESSIE_NEWS_VALIDATION_SCREENSHOTS
  ?? resolve(REPO_ROOT, 'e2e/screenshots/news-validation'))
const before = process.argv.includes('--before')
await assertFreshServersAvailable()
const admin = await startAdmin()
const browser = await launchBrowser()
const viewports = [{ name: 'desktop-1280', width: 1280, height: 900 },
  { name: 'phone-390', width: 390, height: 844 }]
try {
  await mkdir(output, { recursive: true })
  for (const viewport of viewports) {
    const page = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height } })
    await page.goto(`${ADMIN_URL}/e2e/news-validation/index.html`, { waitUntil: 'domcontentloaded' })
    const dialog = page.getByRole('dialog', { name: 'New article' })
    await dialog.waitFor()
    if (!before) await dialog.getByRole('button', { name: 'Create article' }).click()
    if (!before) {
      const title = dialog.locator('input').first()
      assert.equal(await title.getAttribute('aria-invalid'), 'true')
      const errorId = await title.getAttribute('aria-describedby')
      assert.ok(errorId)
      const error = dialog.locator(`#${errorId}`)
      assert.equal(await error.getAttribute('role'), 'alert')
      assert.match(await error.getAttribute('class'), /danger-text/u)
    }
    assert.equal(await page.evaluate(() => window.__newsFixture.writes()), 0,
      'blank title never sends an API write')
    await dialog.waitFor()
    await dialog.evaluate((element) => { element.scrollTop = 0 })
    await page.screenshot({ path: resolve(output, `${viewport.name}-news-title-required.png`), fullPage: true })
    if (viewport.name === 'phone-390') {
      await dialog.evaluate((element) => {
        for (const scrollable of [element, ...element.querySelectorAll('*')]) {
          if (scrollable.scrollHeight > scrollable.clientHeight) scrollable.scrollTop = scrollable.scrollHeight
        }
      })
      await page.screenshot({ path: resolve(output, `${viewport.name}-news-title-required-actions.png`), fullPage: true })
    }
    if (!before) {
      await checkEditedArticle(page)
      await checkVisibility(page)
      await checkArticleRetry(page)
    }
    await page.close()
  }
  await writeFile(resolve(output, 'verification.json'), JSON.stringify({
    revision: process.env.GIT_COMMIT ?? 'set by caller', viewports,
    state: 'new article with blank title after submit', passed: true,
  }, null, 2))
  console.log(`News editor validation checks passed; screenshots: ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
