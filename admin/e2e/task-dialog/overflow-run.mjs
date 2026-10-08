import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const output = resolve(REPO_ROOT, 'e2e/screenshots/task-dialog-overflow')
await mkdir(output, { recursive: true })
process.env.NESSIE_TASK_DIALOG_E2E_FIXTURE = '1'
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  for (const width of [1024, 390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 954 }, deviceScaleFactor: 2 })
    const page = await context.newPage()
    page.on('pageerror', (error) => console.error(error.message))
    await context.route('**/api/**', async (route) => {
      const attachment = new URL(route.request().url()).pathname.startsWith('/api/attachments/')
      await route.fulfill(attachment
        ? { status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#4055a5"/></svg>' }
        : { status: 401, contentType: 'application/json', body: '{"error":{"code":"UNAUTHORIZED","message":"signed out"}}' })
    })
    try {
      await page.goto(`${ADMIN_URL}/e2e/task-dialog/index.html?scenario=details&overflow=1`)
      await page.locator('[data-ready="true"]').waitFor()
      const dialog = page.getByRole('dialog', { name: 'Task details' })
      await dialog.getByTestId('task-documents').waitFor()
      await page.waitForTimeout(400)
      const geometry = await dialog.evaluate((node) => {
        const body = node.querySelector('.task-dialog-body')
        const meta = node.querySelector('.task-dialog-meta')
        const bodyRect = body.getBoundingClientRect()
        const metaRect = meta.getBoundingClientRect()
        return {
          overflow: node.scrollWidth > node.clientWidth,
          bodyRight: bodyRect.right, metaLeft: metaRect.left,
          sameRow: bodyRect.top < metaRect.bottom && metaRect.top < bodyRect.bottom,
          escapingSections: [...body.children].filter((child) => child.getBoundingClientRect().right > bodyRect.right + 1).map((child) => child.className),
        }
      })
      assert.equal(geometry.overflow, false, `dialog stays inside ${width}px`)
      assert.deepEqual(geometry.escapingSections, [], `left sections stay in their own column at ${width}px`)
      if (geometry.sameRow) assert.ok(geometry.bodyRight <= geometry.metaLeft, 'metadata never overlaps content')
      await page.screenshot({ path: resolve(output, `ticket-${width}.png`), fullPage: true })
      await dialog.getByTestId('task-comment-composer').scrollIntoViewIfNeeded()
      await page.screenshot({ path: resolve(output, `ticket-comments-${width}.png`), fullPage: true })
      console.log(`ok ticket overflow ${width}×954`)
    } finally { await context.close() }
  }
} finally {
  await browser.close()
  await stopProcess(admin)
}
console.log(`Ticket layout proof: ${output}`)
