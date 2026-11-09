import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { ADMIN_URL, chromiumPath } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const admin = await startAdmin({ reuseExisting: false })
const browser = await chromium.launch({ executablePath: chromiumPath(), headless: true })
const events = []
try {
  const page = await browser.newPage()
  await page.route(ADMIN_URL + '/api/1/envelope/**', async route => {
    const lines = route.request().postData().split('\n')
    for (let index = 1; index + 1 < lines.length; index += 2) {
      if (JSON.parse(lines[index]).type === 'event') events.push(JSON.parse(lines[index + 1]))
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
  })
  await page.route(ADMIN_URL + '/api/diagnostics/*', route => route.fulfill({
    status: route.request().url().endsWith('/missing') ? 404 : 500, body: '{}',
  }))
  await page.goto(ADMIN_URL + '/e2e/error-reporting/index.html')
  await page.getByRole('heading', { name: 'Diagnostics fixture' }).waitFor()
  for (const name of ['Throw an error', 'Reject a promise', 'Log an error',
    'Load missing resource', 'Load failed resource', 'Report handled failures']) {
    await page.getByRole('button', { name, exact: true }).click()
  }
  assert.equal(await page.evaluate(() => window.flushDiagnostics()), true)
  await page.getByRole('link', { name: 'Open missing page' }).click()
  await page.getByRole('heading', { name: 'Page not found', exact: true }).waitFor()
  await page.evaluate(() => window.flushDiagnostics())
  const serialized = JSON.stringify(events)
  for (const message of ['Unhandled diagnostic test error', 'Rejected diagnostic test promise',
    'Logged diagnostic test error', 'Handled diagnostic failure 11', 'Page not found']) {
    assert.ok(serialized.includes(message), message + ' reached the collector')
  }
  for (const status of [404, 500]) {
    assert.ok(events.some(event => JSON.stringify(event).includes('/api/diagnostics/')
      && JSON.stringify(event).includes(String(status))), 'HTTP ' + status + ' reached the collector')
  }
  const handled = events.filter(event => event.tags?.['error.kind'] === 'query')
  assert.equal(handled.length, 12, JSON.stringify(handled.map(event => event.exception?.values)))
  const missing = events.find(event => event.message === 'Page not found')
  assert.equal(missing.tags['http.status_code'], 404)
  assert.ok(missing.breadcrumbs.some(crumb => crumb.category === 'navigation'
    && crumb.data?.to?.includes('/e2e/error-reporting/missing')))
  assert.ok(events.some(event => event.exception?.values?.some(value => value.stacktrace?.frames?.length)))
  await page.getByRole('link', { name: 'Back to channels', exact: true }).click()
  await page.getByRole('heading', { name: 'Diagnostics fixture' }).waitFor()
  console.log(JSON.stringify({ events: events.length, flows: [
    'uncaught error', 'rejected promise', 'console error', 'HTTP 404', 'HTTP 500',
    'twelve handled failures', '404 navigation breadcrumbs', '404 recovery',
  ] }))
} finally {
  await browser.close()
  await stopProcess(admin)
}
