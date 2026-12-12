import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { createMailFixtures } from '../connected-mail/fixtures.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'

export const mailboxPagination = async (browser, artifacts, width, height) => {
  const fixture = createMailFixtures()
  const context = await browser.newContext({ viewport: { width, height } })
  await context.addInitScript(() => {
    localStorage.setItem('nessie.admin.token', 'pagination-mail-fixture')
    localStorage.setItem('nessie.language', 'en-GB')
    class QuietWebSocket extends EventTarget {
      static OPEN = 1
      readyState = 1
      close() {}
      send() {}
    }
    window.WebSocket = QuietWebSocket
  })
  const requests = []
  const errors = []
  await context.route('**/api/**', (route, request) => {
    requests.push(request.url())
    return fixture.respond(route, request)
  })
  const page = await context.newPage()
  page.setDefaultTimeout(60_000)
  page.on('pageerror', (error) => errors.push(String(error)))
  try {
    await page.goto(`${ADMIN_URL}/mail/gmail/gmail-1`, { waitUntil: 'domcontentloaded' })
    const size = page.getByLabel('Items per page', { exact: true })
    await size.waitFor()
    assert.equal(await size.inputValue(), '25')
    const boundedRequest = page.waitForRequest((request) => {
      const url = new URL(request.url())
      return url.pathname.endsWith('/threads') && url.searchParams.get('pageSize') === '100'
    })
    await size.selectOption('100')
    await boundedRequest
    await page.reload()
    await size.waitFor()
    assert.equal(await size.inputValue(), '100')
    await page.getByRole('option', { name: /Launch checklist/ }).first().waitFor()
    await page.screenshot({ path: resolve(artifacts, `mail-100-reloaded-${width}.png`), fullPage: true })
    const geometry = await size.boundingBox()
    assert.ok(geometry && geometry.y + geometry.height <= height, 'Mailbox display control remains visible')
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Mailbox fits phone width')
    assert.ok(requests.some((request) => new URL(request).searchParams.get('pageSize') === '100'))
    assert.deepEqual(errors, [])
    assert.deepEqual(fixture.unhandled, [])
  } finally {
    await context.close()
  }
}
