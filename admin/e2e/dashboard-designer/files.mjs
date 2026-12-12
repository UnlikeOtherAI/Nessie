import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { waitForStackSettled } from '../navigation/lib/freeze.mjs'
import { createDashboardFixture, ids } from './fixtures.mjs'

/**
 * The Files tab inside the real conversation screen: a shared channel and the
 * Personal Assistant's, at 1280 and 390 px. The grid's own states are the
 * conversation-files suite's (`e2e/conversation-files/run.mjs`); this proves
 * the tab reaches the grid in its real frame, with its real tab strip above.
 */

const evidenceDir = process.env.NESSIE_FILES_EVIDENCE_DIR
assert.ok(evidenceDir && isAbsolute(evidenceDir), 'NESSIE_FILES_EVIDENCE_DIR must be an absolute external path')
const output = resolve(evidenceDir)
const fromCheckout = relative(REPO_ROOT, output)
assert.ok(fromCheckout === '..' || fromCheckout.startsWith(`..${sep}`) || isAbsolute(fromCheckout),
  'Screenshot evidence must live outside the checkout')

const fileId = (n) => `33333333-3333-4333-8333-${String(700 + n).padStart(12, '0')}`
const file = (n, filename, mime) => ({
  createdAt: '2026-10-02T09:00:00.000Z', filename, hasThumbnail: mime.startsWith('image/'), id: fileId(n),
  kind: mime.startsWith('image/') ? 'image' : 'file', messageId: fileId(50 + n), mime,
  organizationId: ids.org, sizeBytes: '2048', threadId: ids.thread,
})
const FILES = [file(1, 'delivery-chart.png', 'image/png'), file(2, 'delivery-notes.txt', 'text/plain')]
// One opaque pixel: enough for the tile to draw a picture.
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')

const server = await startAdmin({ reuseExisting: false })
let browser
try {
  assert.ok((await fetch(ADMIN_URL).then((response) => response.text())).includes('@vite/client'))
  await mkdir(output, { recursive: true })
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    for (const personalAssistant of [false, true]) {
      const fixture = createDashboardFixture({ workspaceChannel: true, personalAssistant })
      const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390, locale: 'en-GB' })
      await context.addInitScript(() => {
        localStorage.setItem('nessie.admin.token', 'dashboard-eval')
        localStorage.setItem('nessie.theme.choice', 'nebula')
        localStorage.setItem('nessie.theme.applied', 'nebula')
      })
      const fileReads = []
      await context.route('**/api/**', (route) => {
        const url = new URL(route.request().url())
        if (url.pathname === `/api/v1/messaging/channels/${ids.channel}/files`) {
          fileReads.push(url.search)
          return route.fulfill({ json: { data: FILES, meta: { hasMore: false, nextCursor: null, prevCursor: null } } })
        }
        if (url.pathname === `/api/attachments/${FILES[0].id}/thumbnail`) {
          return route.fulfill({ body: PIXEL, contentType: 'image/png' })
        }
        if (url.pathname === `/api/attachments/${FILES[1].id}`) {
          return route.fulfill({ body: 'Delivered 31 tickets this week.', contentType: 'text/plain' })
        }
        return fixture.respond(route)
      })
      await context.routeWebSocket('**/api/v1/messaging/activity*', fixture.connect)
      const page = await context.newPage()
      page.setDefaultTimeout(120_000)
      const errors = []
      page.on('pageerror', (error) => errors.push(String(error)))
      await page.goto(`${ADMIN_URL}/channels/${ids.channel}?tab=files`, { waitUntil: 'domcontentloaded' })
      const tiles = page.getByTestId('channel-file-tile')
      await tiles.first().waitFor()
      await page.waitForFunction(() =>
        document.querySelector('[data-testid="channel-file-tile"] img')?.naturalWidth > 0)
      await waitForStackSettled(page)
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ animations: 'disabled', caret: 'hide',
        path: resolve(output, `${width}-${personalAssistant ? 'private-assistant' : 'channel'}-files.png`) })

      assert.equal(await tiles.count(), 2)
      assert.ok(fileReads.length > 0 && fileReads.every((search) => search.includes('limit=100')),
        'the tab reads its files a full page at a time')
      assert.equal(await page.getByRole('heading', { name: 'File browsing isn’t available yet' }).count(), 0)
      assert.equal(await page.getByRole('button', { name: 'View messages', exact: true }).count(), 0)
      // Neither conversation is with an agent that keeps documents of its own.
      assert.equal(await page.getByTestId('channel-files-agent-documents').count(), 0)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      if (width === 390) {
        const bounds = await tiles.first().boundingBox()
        assert.ok(bounds && bounds.height >= 44 && bounds.width >= 44)
      }
      // A tile is a button: the keyboard opens the file in the shared viewer, and Escape returns to the grid.
      const notes = page.getByRole('button', { name: 'View delivery-notes.txt', exact: true })
      await notes.focus()
      await notes.press('Enter')
      await page.getByTestId('attachment-viewer').getByText('Delivered 31 tickets this week.').waitFor()
      await page.keyboard.press('Escape')
      await page.getByTestId('attachment-viewer').waitFor({ state: 'detached' })
      assert.equal(new URL(page.url()).searchParams.get('tab'), 'files')
      assert.deepEqual(errors, [])
      await context.close()
    }
  }
} finally {
  await browser?.close()
  await stopProcess(server)
}
