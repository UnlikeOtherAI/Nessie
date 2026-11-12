import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

// Run on the base renderer with the same fixture data for --before evidence.
// Capture is opt-in: two images per revision, four across the matched pair.
const before = process.argv.includes('--before')
const capture = process.argv.includes('--capture')
const artifacts = process.env.NESSIE_ADMIN_FOUNDATIONS_ARTIFACTS_DIR
  ?? resolve(homedir(), '.nessie/testing/admin-foundations')
const remoteOrigin = 'https://image-policy.example'
const picture = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="100">'
  + '<rect width="320" height="100" fill="#247d86"/><text x="20" y="55" fill="white">Preview image</text></svg>'

await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting: false })
let browser
try {
  browser = await launchBrowser()
  if (capture) await mkdir(artifacts, { recursive: true })
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB',
      ...(width === 390 ? { hasTouch: true, isMobile: true } : {}) })
    const foreignRequests = []
    await context.route(`${remoteOrigin}/**`, async route => {
      foreignRequests.push(route.request().url())
      await route.fulfill({ body: picture, contentType: 'image/svg+xml' })
    })
    await context.route('**/api/**', async route => {
      const path = new URL(route.request().url()).pathname
      if (path.startsWith('/api/attachments/')) {
        await route.fulfill({ body: picture, contentType: 'image/svg+xml' })
      } else if (path === '/api/auth/me') {
        await route.fulfill({ status: 401, json: { error: { message: 'Signed out' } } })
      } else {
        await route.fulfill({ json: { data: [] } })
      }
    })
    const page = await context.newPage()
    const network = await context.newCDPSession(page)
    await network.send('Network.enable')
    network.on('Network.requestWillBeSent', event => {
      if (event.request.url.startsWith(remoteOrigin)) {
        console.log('Remote image request initiator:', JSON.stringify(event.initiator))
      }
    })
    await page.goto(`${ADMIN_URL}/e2e/task-dialog/index.html?scenario=details&imagePolicy=1&theme=light`)
    await page.locator('[data-ready="true"]').waitFor()
    await page.getByTestId('task-description-read').click()
    const editor = page.getByRole('textbox', { name: 'Description', exact: true })
    await editor.waitFor()
    await editor.locator('img[data-attachment-src]').waitFor()
    await editor.locator('img[data-attachment-src]').evaluate(image => image.decode())
    if (before) {
      await editor.locator(`img[src^="${remoteOrigin}"]`).evaluate(image => image.decode())
      assert.ok(foreignRequests.length > 0, 'the base reproduces an external image request on edit')
    } else {
      await editor.getByTestId('blocked-remote-image').waitFor()
      assert.equal(await editor.locator(`img[src^="${remoteOrigin}"]`).count(), 0)
      assert.deepEqual(foreignRequests, [], 'opening stored Markdown must not contact its external image origin')
    }
    if (capture) await page.screenshot({ path: resolve(artifacts, `${before ? 'before' : 'after'}-ticket-images-${width}.png`) })
    await editor.press('ControlOrMeta+End')
    await editor.press('Enter')
    await editor.pressSequentially('Saved image policy check.')
    if (!before) assert.deepEqual(foreignRequests, [], 'editing cannot start a remote image request')
    await page.getByRole('button', { name: 'Done', exact: true }).click()
    await page.waitForFunction(() => window.taskDialogCalls.some(call => call.method === 'PATCH'
      && typeof call.body?.detail === 'string' && call.body.detail.includes('Saved image policy check.')))
    const saved = await page.evaluate(() => window.taskDialogCalls.filter(call => call.method === 'PATCH'
      && typeof call.body?.detail === 'string').at(-1).body.detail)
    assert.ok(saved.includes('https://image-policy.example/pixel.png'))
    assert.ok(saved.includes('/api/attachments/40000000-0000-4000-8000-000000000001'))
    if (!before) assert.deepEqual(foreignRequests, [], 'closing the editor cannot start a remote image request')
    await page.getByTestId('task-description-read').click()
    if (!before) {
      await editor.getByTestId('blocked-remote-image').waitFor()
      assert.deepEqual(foreignRequests, [], 'saving and reopening cannot establish trusted authorship')
    }
    await context.close()
  }
  console.log(`Ticket image policy ${before ? 'baseline reproduction' : 'checks'} passed at 1280px and 390px.`)
} finally {
  await browser?.close()
  await stopProcess(admin)
}
