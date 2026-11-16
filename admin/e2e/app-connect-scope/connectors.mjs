import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const screenshots = process.env.CONNECTOR_SCREENSHOTS
const admin = await startAdmin()
const browser = await launchBrowser()
const fixture = `${ADMIN_URL}/e2e/app-connect-scope/index.html`
const capture = async (page, name) => {
  if (!screenshots) return
  await mkdir(screenshots, { recursive: true })
  await page.screenshot({ fullPage: true, path: resolve(screenshots, `${name}.png`) })
}
const openKeyForm = async (page, query = '') => {
  await page.goto(`${fixture}?view=connect&connector=odoo${query}`)
  await page.getByTestId('app-connect-confirm').click()
  await page.getByRole('button', { name: 'Add the key', exact: true }).click()
  await page.getByLabel('Odoo website address', { exact: true }).waitFor()
}
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 } })
    // The provider is outside this fixture. Keep its link and blocked-popup recovery real.
    await context.addInitScript(() => { window.open = () => null })
    const page = await context.newPage()
    await page.goto(`${fixture}?view=shelf`)
    for (const slug of ['odoo', 'google-analytics']) {
      const card = page.getByTestId(`integration-${slug}`)
      await card.waitFor()
      assert.equal(await card.getAttribute('href'), `/admin/apps/${slug}`)
      await card.getByLabel('Verified by Nessie').waitFor()
    }
    await capture(page, `verified-connectors-${width}`)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    for (const connector of ['odoo', 'google-analytics']) {
      await page.goto(`${fixture}?view=detail&connector=${connector}`)
      await page.getByTestId('app-detail-hero').waitFor()
      await page.getByRole('link', { name: 'Read the full guide' }).waitFor()
      await capture(page, `${connector}-detail-${width}`)
    }
    await openKeyForm(page)
    const key = page.getByLabel('API key or token', { exact: true })
    assert.equal(await key.getAttribute('type'), 'password')
    await key.fill('synthetic-odoo-key')
    await page.getByLabel('Odoo website address', { exact: true }).fill('https://example.odoo.com/path')
    await page.getByRole('button', { name: 'Save key', exact: true }).click()
    assert.equal(await page.evaluate(() => window.__appConnectScopeFixture.calls.some((call) => call.path.endsWith('/secret'))), false)
    await page.getByText('Enter an HTTPS website address without a path, password or query.').waitFor()
    assert.equal(await page.evaluate(() => window.__appConnectScopeFixture.calls.some((call) => call.path.endsWith('/secret'))), false)
    await page.getByLabel('Odoo website address', { exact: true }).fill('https://example.odoo.com/')
    await page.getByLabel('Database name (optional)', { exact: true }).fill('demo-company')
    await capture(page, `odoo-masked-key-${width}`)
    await page.getByRole('button', { name: 'Save key', exact: true }).click()
    await page.getByRole('button', { name: 'Done', exact: true }).waitFor()
    const secretCall = await page.evaluate(() => window.__appConnectScopeFixture.calls.find((call) => call.path.endsWith('/secret')))
    assert.deepEqual(secretCall.body, {
      secret: 'synthetic-odoo-key', shared: false,
      odoo: { baseUrl: 'https://example.odoo.com', database: 'demo-company' },
    })
    assert.equal(await page.getByText('synthetic-odoo-key', { exact: true }).count(), 0)
    await openKeyForm(page, '&failSecret=1')
    await page.getByLabel('Odoo website address', { exact: true }).fill('https://example.odoo.com')
    await key.fill('synthetic-odoo-key')
    await page.getByRole('button', { name: 'Save key', exact: true }).click()
    await page.getByRole('alert').filter({ hasText: 'The key could not be saved.' }).waitFor()
    assert.equal(await key.inputValue(), '')
    assert.equal(await page.getByLabel('Odoo website address', { exact: true }).inputValue(), 'https://example.odoo.com')
    await capture(page, `odoo-key-retry-${width}`)
    await page.goto(`${fixture}?view=connect&connector=google-analytics`)
    await page.getByTestId('app-connect-confirm').click()
    await page.getByTestId('app-connect-popup-blocked').waitFor()
    assert.match(await page.getByRole('link', { name: 'Open sign-in' }).getAttribute('href'), /^https:\/\/accounts\.google\.com\//)
    assert.equal(await page.getByLabel('API key or token', { exact: true }).count(), 0)
    await page.getByRole('button', { name: 'Close', exact: true }).click()
    await openKeyForm(page)
    await page.getByLabel('Odoo website address', { exact: true }).fill('https://example.odoo.com/')
    await page.getByLabel('Database name (optional)', { exact: true }).fill('demo')
    await key.fill('synthetic-odoo-key')
    await capture(page, `odoo-masked-key-${width}`)
    await page.getByRole('button', { name: 'Save key', exact: true }).click()
    await page.getByRole('button', { name: 'Done', exact: true }).waitFor()
    const posted = await page.evaluate(() => window.__appConnectScopeFixture.calls.find((call) => call.path.endsWith('/secret')))
    assert.deepEqual(posted.body, { secret: 'synthetic-odoo-key', shared: false,
      odoo: { baseUrl: 'https://example.odoo.com', database: 'demo' } })
    assert.equal(await page.locator('body').innerText().then((text) => text.includes('synthetic-odoo-key')), false)
    await openKeyForm(page, '&failSecret=1')
    await page.getByLabel('Odoo website address', { exact: true }).fill('https://example.odoo.com')
    await key.fill('synthetic-odoo-key')
    await page.getByRole('button', { name: 'Save key', exact: true }).click()
    await page.getByText('The key could not be saved. Check the details and try again.').waitFor()
    assert.equal(await key.inputValue(), '')
    assert.equal(await page.getByLabel('Odoo website address', { exact: true }).inputValue(), 'https://example.odoo.com')
    await capture(page, `odoo-key-retry-${width}`)
    await context.close()
  }
  console.log('Verified connector shelf, Odoo key submission/recovery and Google OAuth doorway passed at 1280 and 390 px.')
} finally {
  await browser.close()
  await stopProcess(admin)
}
