import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { callbackPage } from '../../../api/src/routes/board-sources/callback-page.ts'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { REPO_ROOT } from '../navigation/lib/config.mjs'

const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', () =>
  resolve(`http://127.0.0.1:${server.address().port}`)))
const shots = resolve(REPO_ROOT, '.tmp/board-source-callback')
await mkdir(shots, { recursive: true })
const admin = createServer((request, response) => {
  response.setHeader('content-type', 'text/html')
  response.end(`<html><body>Accounts<script>window.received=[];
    window.addEventListener('message',e=>window.received.push({origin:e.origin,data:e.data}))</script></body></html>`)
})
const adminOrigin = await listen(admin)
const api = createServer((request, response) => {
  response.setHeader('content-type', 'text/html')
  response.end(callbackPage(true, '', request.url === '/missing' ? null : adminOrigin))
})
const apiOrigin = await listen(api)
const browser = await launchBrowser()
try {
  for (const width of [390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 800 } })
    await page.goto(`${adminOrigin}/settings/accounts?tab=tickets`)
    const opening = page.waitForEvent('popup')
    await page.evaluate(url => window.open(url), `${apiOrigin}/callback`)
    const popup = await opening
    await popup.waitForLoadState()
    await page.waitForFunction(() => window.received.length === 1)
    const received = await page.evaluate(() => window.received)
    assert.deepEqual(received, [{ origin: apiOrigin, data: { source: 'nessie-board-source', ok: true } }])
    await popup.screenshot({ path: resolve(shots, `callback-${width}.png`), fullPage: true })
    await popup.close()
    await page.close()
  }
  const standalone = await browser.newPage()
  await standalone.goto(`${apiOrigin}/callback`)
  await standalone.waitForURL(`${adminOrigin}/settings/accounts?tab=tickets`)
  await standalone.goto(`${apiOrigin}/missing`)
  assert.equal(standalone.url(), `${apiOrigin}/missing`)
  console.log('PASS: exact cross-origin opener target, fixed standalone return, missing-origin refusal at 390/1280')
} finally {
  await browser.close()
  await Promise.all([new Promise(resolve => admin.close(resolve)), new Promise(resolve => api.close(resolve))])
}
