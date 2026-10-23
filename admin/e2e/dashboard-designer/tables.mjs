import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { waitForStackSettled } from '../navigation/lib/freeze.mjs'
import { createDashboardFixture, dashboardPath, ids } from './fixtures.mjs'
import { installDocumentFixtures, spaceId, folderId, nestedId, htmlId } from '../document-reader/fixtures.mjs'

const evidenceDir = process.env.NESSIE_TABLE_EVIDENCE_DIR
assert.ok(evidenceDir && isAbsolute(evidenceDir), 'NESSIE_TABLE_EVIDENCE_DIR must be an absolute external path')
const output = resolve(evidenceDir)
const fromCheckout = relative(REPO_ROOT, output)
assert.ok(fromCheckout === '..' || fromCheckout.startsWith(`..${sep}`) || isAbsolute(fromCheckout),
  'Screenshot evidence must live outside the checkout')
const server = await startAdmin({ reuseExisting: false })
let browser
try {
  assert.ok((await fetch(ADMIN_URL).then((response) => response.text())).includes('@vite/client'))
  await mkdir(output, { recursive: true })
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    for (const host of ['project', 'channel', 'message', 'document']) {
      for (const tableState of ['populated', 'empty']) {
        const caseName = `${width}-${host}-${tableState}`
        if (process.env.NESSIE_TABLE_CASES && !process.env.NESSIE_TABLE_CASES.split(',').includes(caseName)) continue
        const fixture = createDashboardFixture({ tableState, workspaceChannel: host !== 'project', embedTable: host === 'message' })
        const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
        await context.addInitScript(() => {
          localStorage.setItem('nessie.admin.token', 'dashboard-eval')
          localStorage.setItem('nessie.theme.choice', 'nebula')
          localStorage.setItem('nessie.theme.applied', 'nebula')
        })
        if (host === 'document') {
          const documents = await installDocumentFixtures(context, { readOnly: true })
          documents.documentFixture.listedPages.find((row) => row.id === htmlId).latestVersion.body
            = '<p>Weekly delivery evidence</p><div data-dashboard-embed-id="table-evidence"></div>'
          await context.route('**/api/dashboard-embeds/table-evidence', (route) => route.fulfill({
            json: { data: { visible: true, mode: 'live', projection: fixture.projection() } },
          }))
        } else {
          await context.route('**/api/**', fixture.respond)
          await context.routeWebSocket('**/api/activity*', fixture.connect)
        }
        const page = await context.newPage()
        page.setDefaultTimeout(120_000)
        page.setDefaultNavigationTimeout(120_000)
        const errors = []
        page.on('pageerror', (error) => errors.push(String(error)))
        page.on('console', (message) => { if (message.type() === 'error') console.error(message.text()) })
        page.on('requestfailed', (request) => console.error(request.url(), request.failure()))
        const path = host === 'project' ? dashboardPath
          : host === 'document' ? `/knowledge-base/spaces/${spaceId}/items/${folderId}/${nestedId}/${htmlId}?view=tree`
            : host === 'message' ? `/channels/${ids.channel}/threads/${ids.thread}`
              : `/channels/${ids.channel}/threads/${ids.thread}/dashboards/${ids.dashboard}`
        await page.goto(`${ADMIN_URL}${path}`, { waitUntil: 'domcontentloaded' })
        const table = page.locator('table').filter({ has: page.getByRole('columnheader', { name: 'Tickets', exact: true }) }).last()
        await table.waitFor().catch(async (error) => {
          await page.screenshot({ animations: 'disabled', caret: 'hide', path: resolve(output, `${width}-${host}-${tableState}-failure.png`) })
          console.error(await page.locator('body').innerText(), errors, fixture.requests)
          throw error
        })
        await waitForStackSettled(page)
        await page.evaluate(() => document.fonts.ready)
        assert.equal(await table.locator('tbody tr').count(), tableState === 'empty' ? 0 : 8)
        if (tableState === 'populated') {
          assert.match(await table.locator('tbody td').first().getAttribute('title'), /deliberately long reference/)
          assert.ok((await table.locator('tbody td').nth(1).textContent()).includes('2026'))
        }
        const name = `${width}-${host}-${tableState}`
        await page.screenshot({ animations: 'disabled', caret: 'hide', path: resolve(output, `${name}-inline.png`) })
        await writeFile(resolve(output, `${name}-geometry.json`), JSON.stringify(await table.evaluate((element) => {
          const measure = () => [...element.querySelectorAll('caption, th, td')].map((cell) => {
            const rect = cell.getBoundingClientRect()
            const style = getComputedStyle(cell)
            return { tag: cell.tagName, text: cell.textContent, x: rect.x, y: rect.y, width: rect.width, height: rect.height,
              font: style.font, lineHeight: style.lineHeight, padding: style.padding, border: style.border }
          })
          const cells = measure()
          const caption = element.querySelector('caption')
          const previousDisplay = caption?.style.display
          if (caption) caption.style.display = 'none'
          const withoutCaption = measure()
          if (caption) caption.style.display = previousDisplay
          return { cells, withoutCaption }
        }), null, 2))
        if (tableState === 'populated') {
          await table.locator('..').evaluate((viewport) => viewport.scrollTo({ top: viewport.scrollHeight, left: viewport.scrollWidth }))
          await page.screenshot({ animations: 'disabled', caret: 'hide', path: resolve(output, `${name}-scrolled.png`) })
          await table.locator('..').evaluate((viewport) => viewport.scrollTo({ top: 0, left: 0 }))
        }
        await page.getByRole('button', { name: 'Expand Delivery evidence', exact: true }).last().click()
        const dialog = page.getByRole('dialog', { name: 'Delivery evidence', exact: true })
        await dialog.waitFor()
        await dialog.evaluate(async (element) => {
          await Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished.catch(() => undefined)))
        })
        await page.screenshot({ animations: 'disabled', caret: 'hide', path: resolve(output, `${name}-expanded.png`) })
        await page.keyboard.press('Escape')
        await dialog.waitFor({ state: 'hidden' })
        assert.deepEqual(errors, [])
        await context.close()
      }
    }
  }
} finally {
  await browser?.close()
  await stopProcess(server)
}
