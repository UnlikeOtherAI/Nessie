import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve, relative, isAbsolute } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const directory = process.env.YOUR_GUY_EVIDENCE_DIR
const before = process.argv.includes('--before')
if (!directory) throw new Error('Set YOUR_GUY_EVIDENCE_DIR outside the worktree.')
const inside = relative(REPO_ROOT, resolve(directory))
assert.ok(inside && (inside.startsWith('..') || isAbsolute(inside)))
await mkdir(directory, { recursive: true })
const server = await startAdmin({ reuseExisting: false })
let browser
try {
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width === 390 })
    const errors = [], unexpectedImages = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('request', (request) => {
      if (request.url().includes('attacker.example') || request.url().includes('/api/attachments/')) {
        unexpectedImages.push(request.url())
      }
    })
    for (const state of ['markdown', 'overflow', 'permissions', 'new', 'detail']) {
      const setup = state === 'new' || state === 'detail'
      await page.goto(`${ADMIN_URL}/e2e/${setup ? 'site-agents' : 'your-guy'}/index.html?state=${state}`)
      await (setup ? page.getByLabel('Product name') : state === 'permissions'
        ? page.getByRole('heading', { name: 'Connect a program' }) : page.getByRole('log')).waitFor()
      await page.evaluate(() => document.fonts.ready)
      if (!before) {
        if (state === 'markdown') {
          await page.getByRole('heading', { name: 'Current stock' }).waitFor()
          assert.equal(await page.locator('strong').first().textContent(), 'Check stock')
          assert.equal(await page.locator('table tbody td').first().textContent(), 'Flour')
        }
        if (state === 'overflow') {
          assert.equal(await page.locator('img, script:not([src]):not([type="module"])').count(), 0)
          assert.equal(await page.getByRole('button', { name: /save diagram|apply diagram/i }).count(), 0)
          assert.equal(await page.locator('pre code.language-mermaid').count(), 1)
        }
        if (state === 'permissions') {
          const all = page.getByRole('checkbox', { name: 'All requested permissions' })
          assert.equal(await all.isChecked(), true)
          await all.uncheck()
          await page.getByRole('button', { name: /^(Tick|Check) all$/ }).click()
          await page.getByRole('button', { name: 'Clear all' }).click()
          const website = page.getByRole('checkbox', { name: 'Use website tools' })
          await website.waitFor()
          assert.equal(await website.isChecked(), false)
          await website.check(); assert.equal(await website.isChecked(), true)
          await website.uncheck()
        }
        if (setup) {
          const enabled = page.getByRole('switch', { name: 'Available in Nessie' })
          await enabled.waitFor()
          assert.equal(await enabled.isChecked(), false)
        }
      }
      await page.evaluate(() => {
        for (const element of document.querySelectorAll('*')) {
          if (element instanceof HTMLElement) element.scrollTop = 0
        }
        window.scrollTo(0, 0)
      })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false,
        `${state} overflows at ${width}`)
      await page.screenshot({ path: resolve(directory, `${state}-${width}.png`), fullPage: true, animations: 'disabled' })
      if (!before && state === 'markdown') {
        await page.getByRole('button', { name: /expand.*table/i }).click()
        await page.getByRole('dialog').waitFor()
        await page.screenshot({ path: resolve(directory, `markdown-table-${width}.png`),
          fullPage: true, animations: 'disabled' })
        await page.getByRole('dialog').getByRole('button', { name: /close/i }).click()
        await page.getByRole('dialog').waitFor({ state: 'hidden' })
      }
      if (!before && state === 'detail') {
        await page.getByRole('switch', { name: 'Available in Nessie' }).click()
        await page.getByRole('button', { name: 'Save changes', exact: true }).click()
        await page.getByRole('button', { name: 'Open agent', exact: true }).waitFor()
        await page.evaluate(() => {
          for (const element of document.querySelectorAll('*')) {
            if (element instanceof HTMLElement) element.scrollTop = 0
          }
          window.scrollTo(0, 0)
        })
        await page.screenshot({ path: resolve(directory, `detail-enabled-${width}.png`), fullPage: true,
          animations: 'disabled' })
      }
    }
    assert.deepEqual(errors, [])
    assert.deepEqual(unexpectedImages, [])
    await page.close()
  }
  console.log('Your Guy changed UI states verified at desktop and phone widths.')
} finally { await browser?.close(); await stopProcess(server) }
