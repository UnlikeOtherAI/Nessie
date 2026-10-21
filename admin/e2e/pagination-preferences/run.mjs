import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { homedir } from 'node:os'
import { mailboxPagination } from './mailbox.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

await assertFreshServersAvailable()
const admin = await startAdmin()
const browser = await launchBrowser()
const artifacts = process.env.NESSIE_PAGINATION_ARTIFACTS_DIR ?? resolve(homedir(), '.nessie', 'testing', 'pagination-preferences')
await mkdir(artifacts, { recursive: true })
const errors = []
try {
  for (const [width, height] of [[1280, 900], [390, 844]]) {
    const context = await browser.newContext({ viewport: { width, height } })
    let page = await context.newPage()
    page.on('pageerror', (error) => errors.push(String(error)))
    const open = async (surface, viewer = 'reader') => {
      await page.close()
      page = await context.newPage()
      page.on('pageerror', (error) => errors.push(String(error)))
      await page.goto(`${ADMIN_URL}/e2e/index-consistency/index.html?surface=${surface}&viewer=${viewer}`,
        { waitUntil: 'domcontentloaded' })
      try {
        await page.getByLabel('Items per page', { exact: true }).waitFor()
      } catch (error) {
        await page.screenshot({ path: resolve(artifacts, `failure-${surface}-${width}.png`), fullPage: true })
        console.error('Fixture render:', page.url(), await page.locator('body').innerText())
        throw error
      }
      assert.deepEqual(errors, [], `Rendering ${surface}`)
    }
    const size = () => page.getByLabel('Items per page', { exact: true })
    await open('agents')
    assert.equal(await size().inputValue(), '25')
    await size().selectOption('100')
    await page.waitForURL((url) => url.searchParams.get('limit') === '100')
    await page.reload()
    assert.equal(await size().inputValue(), '100')
    await page.screenshot({ path: resolve(artifacts, `agents-100-reloaded-${width}.png`), fullPage: true })
    await open('computers')
    assert.equal(await size().inputValue(), '25')
    await size().selectOption('50')
    await page.waitForURL((url) => url.searchParams.get('limit') === '50')
    await open('agents')
    assert.equal(await size().inputValue(), '100')
    await open('computers')
    assert.equal(await size().inputValue(), '50')
    await page.reload()
    assert.equal(await size().inputValue(), '50')
    await page.screenshot({ path: resolve(artifacts, `computers-50-reloaded-${width}.png`), fullPage: true })
    await open('teams')
    assert.equal(await size().inputValue(), '25')
    await size().selectOption('100')
    await page.reload()
    assert.equal(await size().inputValue(), '100')
    for (const surface of ['threads', 'sync']) {
      await open(surface)
      await size().selectOption('100')
      await page.waitForURL((url) => [...url.searchParams].some(([key, value]) => key.endsWith('limit') && value === '100'))
      await page.reload()
      await size().waitFor()
      assert.equal(await size().inputValue(), '100')
      const control = await size().boundingBox()
      assert.ok(control && control.y + control.height <= height, `${surface} pager stays visible`)
      const article = page.locator('article').first()
      if (surface === 'sync') assert.ok(await article.evaluate((element) => {
        const bounds = element.getBoundingClientRect()
        return [...element.querySelectorAll('button')].every((button) => {
          const rect = button.getBoundingClientRect()
          return rect.left >= bounds.left && rect.right <= bounds.right
        })
      }), 'Sync review actions fit its list')
      await page.screenshot({ path: resolve(artifacts, `${surface}-100-reloaded-${width}.png`), fullPage: true })
      const requests = await page.evaluate(() => window.indexFixture.calls)
      assert.ok(requests.some((request) => request.path.includes('limit=100')), `${surface} bounded request`)
    }
    await open('agents', 'other-reader')
    assert.equal(await size().inputValue(), '25')
    await open('agents')
    assert.equal(await size().inputValue(), '100')
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'No horizontal overflow')
    await context.close()
    await mailboxPagination(browser, artifacts, width, height)
  }
  assert.deepEqual(errors, [])
  console.log(`Pagination preferences passed at desktop and phone sizes. Artifacts: ${artifacts}`)
} catch (error) {
  console.error('Browser errors:', errors)
  throw error
} finally {
  await browser.close()
  await stopProcess(admin)
}
