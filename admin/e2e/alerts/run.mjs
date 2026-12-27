import assert from 'node:assert/strict'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'

// Run against the shared admin instance. The fixture serves all alert reads and writes locally.
const browser = await launchBrowser()
try {
  const page = await browser.newPage({ locale: 'en-GB', viewport: { width: 1280, height: 900 } })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const params = () => new URL(page.url()).searchParams
  const next = page.getByRole('button', { name: 'Next page', exact: true })
  const caller = (n) => page.getByText(`Missed call from Caller ${n} in design`, { exact: true })
  await page.goto(`${ADMIN_URL}/e2e/alerts/index.html?limit=25`, { waitUntil: 'domcontentloaded' })
  await caller(1).waitFor({ timeout: 120_000 })
  await next.click()
  await caller(26).waitFor()
  await page.getByRole('button', { name: 'Unread only (32)', exact: true }).click()
  await caller(1).waitFor()
  assert.deepEqual(Object.fromEntries(params()), { limit: '25', unread: 'true' })
  assert.equal(await caller(2).count(), 0)
  const firstFiltered = await page.evaluate(() => window.__alertPageReads.find((url) => url.includes('unread=true')))
  assert.equal(new URL(firstFiltered, ADMIN_URL).searchParams.has('cursor'), false)
  await next.click()
  await caller(51).waitFor()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await caller(51).waitFor()
  assert.equal(await caller(26).count(), 0)
  await page.getByRole('button', { name: 'Show all', exact: true }).click()
  await caller(2).waitFor()
  assert.deepEqual(Object.fromEntries(params()), { limit: '25' })
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
