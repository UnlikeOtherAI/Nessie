import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { resolveDevPorts } from '../../../scripts/dev-ports.mjs'
import { teamId } from './seed.mjs'

const ports = resolveDevPorts()
const origin = `http://localhost:${ports.admin}`
const artifacts = process.env.SMS_SHOTS_DIR ?? join(homedir(), '.nessie/testing/clients-sms-admin')
await mkdir(artifacts, { recursive: true })
const response = await fetch(`http://127.0.0.1:${ports.api}/__sms-review/control`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ reset: true, seedCall: true }),
})
assert.equal(response.status, 200)
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
try {
  for (const width of [390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: width === 390 ? 844 : 900 },
      locale: 'en-GB' })
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    const directory = '**/api/v1/comms/sms-administration/directory'
    let directoryReads = 0
    await page.route(directory, route => {
      directoryReads += 1
      return route.fulfill({ status: 503, json: { error: { code: 'SMS_OPERATION_UNAVAILABLE' } } })
    })
    await page.goto(origin + '/admin/phone-numbers?tab=calls')
    const usageRow = page.getByRole('row', { name: /Alex Example/ })
    await usageRow.waitFor()
    assert.match(await usageRow.innerText(), /1:01/)
    assert.match(await usageRow.innerText(), /1\.5/)
    assert.match(await usageRow.innerText(), /2 billed min/)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({ path: join(artifacts, `call-usage-after-${width}.png`),
      fullPage: true, animations: 'disabled' })
    assert.equal(directoryReads, 0, 'team call usage is independent of the provider inventory')
    await page.unroute(directory)
    await page.goto(origin + '/admin/teams/' + teamId
      + '/phone-numbers/fabd48a1-edf1-4c02-8d96-149f39809735')
    const callRow = page.getByRole('row', { name: /\+447700900999/ })
    await callRow.waitFor()
    assert.match(await callRow.innerText(), /1\.5/)
    await callRow.scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(artifacts, `call-detail-after-${width}.png`),
      fullPage: true, animations: 'disabled' })
    assert.deepEqual(errors, [])
    await page.close()
  }
  console.log('PASS team call usage and number detail, mobile and desktop')
} finally { await browser.close() }
