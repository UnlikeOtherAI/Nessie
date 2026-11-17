import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const screenshots = process.env.CONNECTOR_SCREENSHOTS
let admin
let browser
let currentPage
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
  admin = await startAdmin({ reuseExisting: false, env: { NESSIE_APP_CONNECT_SCOPE_E2E_FIXTURE: '1' } })
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 } })
    // The provider is outside this fixture. Keep its link and blocked-popup recovery real.
    await context.addInitScript(() => {
      window.open = () => null
      // The source fixture loads more modules than the browser's default 250-entry buffer.
      performance.setResourceTimingBufferSize(20_000)
    })
    const page = await context.newPage()
    currentPage = page
    page.on('pageerror', (error) => console.error('Connector fixture page error:', error))
    page.on('console', (message) => {
      if (message.type() === 'error') console.error('Connector fixture console:', message.text())
    })
    await page.goto(`${fixture}?view=shelf`)
    for (const slug of ['odoo', 'google-analytics']) {
      const card = page.getByTestId(`integration-${slug}`)
      await card.waitFor()
      assert.equal(await card.getAttribute('href'), `/admin/apps/${slug}`)
      await card.getByTitle('Verified by Nessie', { exact: true }).waitFor()
    }
    // Apps Nessie made with no Integrations card come from the store, as the store's own cards.
    const moreApps = page.getByTestId('integrations-more-apps')
    await moreApps.waitFor()
    await page.getByRole('heading', { name: 'More apps Nessie made or reviewed', exact: true }).waitFor()
    assert.deepEqual(await moreApps.getByTestId('app-card-open').allInnerTexts(),
      ['Brave Search', 'DeepCRM', 'Discord', 'Xero'])
    assert.equal(await moreApps.getByTestId('app-card-open').nth(3).getAttribute('href'), '/admin/apps/xero')
    assert.equal(await moreApps.getByRole('button', { name: /^Made by Nessie/ }).count(), 4)
    assert.equal(await moreApps.getByRole('button', { name: /^Built into Nessie/ }).count(), 0)
    assert.equal(await page.evaluate(() => window.__appConnectScopeFixture.calls
      .filter((call) => call.path.startsWith('/api/apps?')).map((call) => call.path).join()), '/api/apps?vouched=true')
    await page.waitForTimeout(300)
    await capture(page, `verified-connectors-${width}`)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    for (const connector of ['odoo', 'google-analytics']) {
      await page.goto(`${fixture}?view=detail&connector=${connector}`)
      await page.getByTestId('app-detail-hero').waitFor()
      await page.getByRole('link', { name: 'Read the full guide' }).waitFor()
      await capture(page, `${connector}-detail-${width}`)
    }
    await page.goto(`${fixture}?view=ordinary&connector=odoo`)
    await page.getByText('A read-only connection for your work.', { exact: true }).waitFor()
    assert.equal(await page.evaluate(() => performance.getEntriesByType('resource')
      .some((entry) => new URL(entry.name).pathname.endsWith('/AppSetupCard.tsx'))), false)
    assert.equal(await page.evaluate(() => window.__appConnectScopeFixture.calls
      .some((call) => call.path.startsWith('/api/agent-app-connection-requests/'))), false)
    // A card offering several apps leads with one; the rest open from the link beneath it.
    await page.goto(`${fixture}?view=offer&connector=odoo`)
    const otherApps = page.getByTestId('app-setup-other-apps')
    await otherApps.waitFor()
    assert.equal(await page.getByRole('button', { name: 'Connect GitHub', exact: true }).count(), 1)
    assert.equal(await page.getByRole('button', { name: 'Connect RepoReader fixture', exact: true }).count(), 0)
    assert.equal((await otherApps.innerText()).trim(), 'Third-party apps that might help us get there')
    // "For {agent} · {scope}" already says it; the offered card adds no sentence repeating it.
    assert.equal(await page.getByText('stays visible before you connect', { exact: false }).count(), 0)
    // The link is smaller than the card's text, measured as drawn.
    const [linkSize, bodySize] = await otherApps.evaluate((button) => [
      parseFloat(getComputedStyle(button.firstElementChild ?? button).fontSize),
      parseFloat(getComputedStyle(document.body).fontSize),
    ])
    assert.ok(linkSize < bodySize, `link ${linkSize}px should be smaller than ${bodySize}px`)
    await otherApps.click()
    await page.getByRole('button', { name: 'Connect RepoReader fixture', exact: true }).waitFor()
    assert.equal(await page.getByTestId('app-setup-trust').count(), 2)
    assert.equal(await otherApps.count(), 0)
    // A built-in app connects on its Integrations page: the card opens that page and starts no sign-in.
    await page.goto(`${fixture}?view=builtin&connector=odoo`)
    const openIntegration = page.getByTestId('app-setup-open-integration')
    await openIntegration.waitFor()
    assert.equal((await openIntegration.innerText()).trim(), 'Connect Gmail')
    await page.getByText('Opens its page in Nessie, where you connect it.', { exact: true }).waitFor()
    // Nessie made the connector, not Gmail.
    // The chip's own text also carries its sentence for assistive technology, so it is not an exact match.
    await page.getByTestId('app-setup-trust').getByText('Built into Nessie').waitFor()
    assert.equal(await page.getByTestId('app-setup-trust').getByText('Made by Nessie').count(), 0)
    assert.equal(await page.getByText('stays visible before you connect', { exact: false }).count(), 0)
    await page.waitForTimeout(300)
    await capture(page, `builtin-card-${width}`)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    await openIntegration.click()
    await page.waitForURL((url) => url.pathname === '/admin/apps/integrations/google-workspace')
    // A store card on the shelf opens that app's own page.
    await page.goto(`${fixture}?view=shelf`)
    await page.getByTestId('integrations-more-apps').getByRole('link', { name: 'Xero', exact: true }).click()
    await page.waitForURL((url) => url.pathname === '/admin/apps/xero')
    assert.equal(await page.evaluate(() => window.__appConnectScopeFixture.calls
      .some((call) => call.path.endsWith('/begin'))), false)
    await page.goto(`${fixture}?view=request&connector=odoo`)
    await page.getByTestId('odoo-app-setup-doorway').waitFor()
    assert.equal(await page.getByTestId('app-setup-other-apps').count(), 0)
    assert.equal(await page.evaluate(() => performance.getEntriesByType('resource')
      .some((entry) => new URL(entry.name).pathname.endsWith('/AppSetupCard.tsx'))), true)
    assert.equal(await page.evaluate(() => window.__appConnectScopeFixture.calls
      .some((call) => call.path.startsWith('/api/agent-app-connection-requests/'))), true)
    assert.equal(await page.locator('input[type="password"]').count(), 0)
    assert.equal(await page.getByRole('link', { name: 'Connect Odoo', exact: true }).getAttribute('href'),
      '/admin/apps/odoo?connect=true')
    await openKeyForm(page)
    const key = page.getByLabel('API key or token', { exact: true })
    assert.equal(await key.getAttribute('type'), 'password')
    await key.fill('synthetic-odoo-key')
    await page.getByLabel('Odoo website address', { exact: true }).fill('https://example.odoo.com/path')
    await page.getByRole('button', { name: 'Save key', exact: true }).click()
    await page.getByText('Enter an HTTPS website address without a path, password or query.').waitFor()
    assert.equal(await page.evaluate(() => window.__appConnectScopeFixture.calls.some((call) => call.path.endsWith('/secret'))), false)
    await page.getByLabel('Odoo website address', { exact: true }).fill('https://example.odoo.com/')
    await page.getByLabel('Database name (optional)', { exact: true }).fill('demo-company')
    assert.equal(await page.getByText('Enter an HTTPS website address without a path, password or query.').count(), 0)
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
    await page.getByRole('alert').filter({ hasText: 'Something went wrong. Try again.' }).waitFor()
    assert.equal(await key.inputValue(), '')
    assert.equal(await page.getByText('The key could not be saved.', { exact: false }).count(), 0)
    assert.equal(await page.getByLabel('Odoo website address', { exact: true }).inputValue(), 'https://example.odoo.com')
    await capture(page, `odoo-key-retry-${width}`)
    await page.goto(`${fixture}?view=connect&connector=google-analytics`)
    await page.getByTestId('app-connect-confirm').click()
    await page.getByTestId('app-connect-popup-blocked').waitFor()
    assert.match(await page.getByRole('link', { name: 'Open sign-in' }).getAttribute('href'), /^https:\/\/accounts\.google\.com\//)
    assert.equal(await page.getByLabel('API key or token', { exact: true }).count(), 0)
    await context.close()
  }
  console.log('Verified connector shelf and its store group, built-in trust wording, Odoo key submission/recovery '
    + 'and Google OAuth doorway passed at 1280 and 390 px.')
} catch (error) {
  if (currentPage && !currentPage.isClosed()) {
    await capture(currentPage, 'connector-fixture-failure').catch(() => undefined)
    console.error('Connector fixture failed at:', currentPage.url())
  }
  throw error
} finally {
  await browser?.close()
  await stopProcess(admin)
}
