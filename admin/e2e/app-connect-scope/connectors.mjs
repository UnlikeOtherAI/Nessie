import assert from 'node:assert/strict'
import { mkdir, readdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { checkSlack } from './slack.mjs'

const screenshots = process.env.CONNECTOR_SCREENSHOTS
let admin
let browser
let currentPage
const fixture = `${ADMIN_URL}/e2e/app-connect-scope/index.html`
// Widths are overridable for evidence captures; the durable check runs at 1280 and 390.
const widths = (process.env.CONNECTOR_WIDTHS ?? '1280,390').split(',').map(Number)
const capture = async (page, name) => {
  if (!screenshots) return
  await mkdir(screenshots, { recursive: true })
  // Let the last state change settle before the picture (PageArrival, focus rings).
  await page.waitForTimeout(300)
  await page.screenshot({ fullPage: true, path: resolve(screenshots, `${name}.png`) })
}
const openKeyForm = async (page, query = '', connector = 'odoo', label = 'Odoo website address') => {
  await page.goto(`${fixture}?view=connect&connector=${connector}${query}`)
  await page.getByTestId('app-connect-confirm').click()
  await page.getByRole('button', { name: 'Add the key', exact: true }).click()
  await page.getByLabel(labelled(label)).waitFor()
}
// A required field's label ends in the shared required marker.
const labelled = (name) => new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( ?\\*)?$`)
const fixtureCalls = (page) => page.evaluate(() => window.__appConnectScopeFixture.calls)
const SUBDOMAIN_REFUSAL = 'Enter only the subdomain: letters, numbers and hyphens, without dots or https://.'
const SERVER_NAME_REFUSAL = 'Enter only the server name, such as now-assist-mcp, without spaces or slashes.'
const SERVICENOW_FIELDS = { instance: 'acme', serverName: 'now-assist-mcp' }
// Nessie's manifest as the fixture lists it: every file in packages/nessie-apps/apps.
const NESSIE_APP_COUNT = (await readdir(resolve(import.meta.dirname, '../../../packages/nessie-apps/apps')))
  .filter((name) => name.endsWith('.json')).length
try {
  admin = await startAdmin({ reuseExisting: false, env: { NESSIE_APP_CONNECT_SCOPE_E2E_FIXTURE: '1' } })
  browser = await launchBrowser()
  for (const width of widths) {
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
    const catalogue = new URL('catalogue.html', fixture)
    await page.goto(catalogue.href)
    const searchApps = page.getByRole('textbox', { name: 'Search apps', exact: true })
    await searchApps.fill('T3')
    await page.getByTestId('integrations-more-apps').getByRole('link', { name: 'T3 Code' }).waitFor()
    await page.getByRole('tab', { name: 'Public store' }).click()
    assert.equal(await searchApps.inputValue(), 'T3')
    await page.getByTestId('apps-filter').waitFor()
    await page.goto(catalogue.href + '?dev&machines=2&retry')
    await page.getByRole('button', { name: 'Connect T3 Code' }).click()
    const host = page.getByTestId('connection-field-instanceHost')
    await page.getByRole('button', { name: 'Laptop' }).waitFor()
    assert.equal(await host.inputValue(), 'studio.t3coderelay.com')
    await page.getByRole('button', { name: 'Laptop' }).click()
    assert.equal(await host.inputValue(), 'laptop.t3coderelay.com')
    await host.fill('https://server.example.com/mcp')
    assert.equal(await host.inputValue(), 'server.example.com')
    await page.getByTestId('app-connect-confirm').click()
    await page.getByRole('button', { name: 'Try again' }).click()
    await page.getByRole('button', { name: 'Done', exact: true }).click()
    await page.getByRole('button', { name: 'Use for Dev' }).waitFor()
    await page.goto(`${fixture}?view=shelf`)
    for (const slug of ['odoo', 'google-analytics']) {
      const card = page.getByTestId(`integration-${slug}`)
      await card.waitFor()
      assert.equal(await card.getAttribute('href'), `/admin/apps/${slug}`)
      await card.getByTitle('Verified by Nessie', { exact: true }).waitFor()
    }
    // Every app in Nessie's manifest comes from the store, as the store's own cards, a page at a time.
    const moreApps = page.getByTestId('integrations-more-apps')
    const cards = moreApps.getByTestId('app-card-open')
    await moreApps.waitFor()
    await page.getByRole('heading', { name: 'Every app Nessie supports', exact: true }).waitFor()
    await page.getByText(`${NESSIE_APP_COUNT} apps`, { exact: true }).waitFor()
    assert.equal(await cards.count(), 48)
    assert.equal((await cards.first().innerText()).trim(), 'Airtable')
    const loadMore = page.getByTestId('integrations-more-apps-load-more')
    assert.equal((await loadMore.innerText()).trim(), `Load more (${NESSIE_APP_COUNT - 48} left)`)
    // A vendor's connector Nessie reviewed, an app Nessie made and a built-in each say which they are.
    assert.ok(await moreApps.getByRole('button', { name: /^Reviewed by Nessie/ }).count() > 20)
    assert.ok(await moreApps.getByRole('button', { name: /^Made by Nessie/ }).count() >= 5)
    assert.ok(await moreApps.getByRole('button', { name: /^Built into Nessie/ }).count() >= 2)
    await page.waitForTimeout(300)
    await capture(page, `verified-connectors-${width}`)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    // Each press asks the server for the next page until it says there is no more.
    const pageOffsets = []
    for (let loaded = 48; loaded < NESSIE_APP_COUNT; loaded += 48) {
      pageOffsets.push(loaded)
      await loadMore.click()
      await page.waitForFunction((count) => document.querySelectorAll(
        '[data-testid="integrations-more-apps"] [data-testid="app-card-open"]').length === count,
      Math.min(loaded + 48, NESSIE_APP_COUNT))
    }
    assert.equal(await loadMore.count(), 0)
    // The server pages and searches; the client asks and filters nothing.
    const search = page.getByTestId('integrations-more-apps-search-input')
    await search.fill('notion')
    await page.waitForFunction(() => document.querySelectorAll(
      '[data-testid="integrations-more-apps"] [data-testid="app-card-open"]').length === 1)
    assert.equal((await cards.first().innerText()).trim(), 'Notion')
    await moreApps.getByRole('button', { name: /^Reviewed by Nessie/ }).first().waitFor()
    await capture(page, `verified-connectors-search-${width}`)
    await search.fill('nothing-matches-this')
    await page.getByText('No app Nessie supports matches “nothing-matches-this”.', { exact: true }).waitFor()
    assert.deepEqual(await page.evaluate(() => [...new Set(window.__appConnectScopeFixture.calls
      .filter((call) => call.path.startsWith('/api/v1/integrations/apps?')).map((call) => call.path))]), [
      '/api/v1/integrations/apps?vouched=true', ...pageOffsets.map((offset) => `/api/v1/integrations/apps?offset=${offset}&vouched=true`),
      '/api/v1/integrations/apps?query=notion&vouched=true', '/api/v1/integrations/apps?query=nothing-matches-this&vouched=true',
    ])
    await page.goto(`${fixture}?view=shelf`)
    await moreApps.waitFor()
    for (const connector of ['odoo', 'google-analytics', 'stripe']) {
      await page.goto(`${fixture}?view=detail&connector=${connector}`)
      await page.getByTestId('app-detail-hero').waitFor()
      await page.getByRole('link', { name: 'Read the full guide' }).waitFor()
      await capture(page, `${connector}-detail-${width}`)
    }
    await openKeyForm(page, '', 'stripe', 'API key or token')
    await page.getByRole('dialog', { name: 'Add an API key' })
      .getByText(/Live keys are read-only\. Use a sandbox key for writes\./).waitFor()
    assert.equal(await page.getByLabel(labelled('API key or token')).getAttribute('type'), 'password')
    await page.goto(`${fixture}?view=ordinary&connector=odoo`)
    await page.getByText('A read-only connection for your work.', { exact: true }).waitFor()
    assert.equal(await page.evaluate(() => performance.getEntriesByType('resource')
      .some((entry) => /\/AppSetupCard(?:\.tsx|-[^/]+\.js)$/.test(new URL(entry.name).pathname))), false)
    assert.equal(await page.evaluate(() => window.__appConnectScopeFixture.calls
      .some((call) => call.path.startsWith('/api/v1/integrations/agent-app-connection-requests/'))), false)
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
    await checkSlack(page, { capture, fixture, openIntegration, width })
    // A store card on the shelf opens that app's own page.
    await page.goto(`${fixture}?view=shelf`)
    // Past the first page alphabetically, so it is found the way a person finds it: by search.
    await page.getByTestId('integrations-more-apps-search-input').fill('xero')
    await page.getByTestId('integrations-more-apps').getByRole('link', { name: 'Xero', exact: true }).click()
    await page.waitForURL((url) => url.pathname === '/admin/apps/xero')
    assert.equal(await page.evaluate(() => window.__appConnectScopeFixture.calls
      .some((call) => call.path.endsWith('/begin'))), false)
    // Odoo's card asks for its address and key in place, with the same fields as Apps.
    await page.goto(`${fixture}?view=request&connector=odoo`)
    const odooCard = page.getByTestId('app-setup-key-form')
    await odooCard.waitFor()
    assert.equal(await page.getByTestId('app-setup-other-apps').count(), 0)
    assert.equal(await page.evaluate(() => performance.getEntriesByType('resource')
      .some((entry) => /\/AppSetupCard(?:\.tsx|-[^/]+\.js)$/.test(new URL(entry.name).pathname))), true)
    assert.equal(await page.evaluate(() => window.__appConnectScopeFixture.calls
      .some((call) => call.path.startsWith('/api/v1/integrations/agent-app-connection-requests/'))), true)
    await odooCard.getByLabel(labelled('Odoo website address')).waitFor()
    await odooCard.getByLabel(labelled('Database name (optional)')).waitFor()
    assert.equal(await page.getByRole('link', { name: 'Connect Odoo', exact: true }).count(), 0)
    await openKeyForm(page)
    const key = page.getByLabel(labelled('API key or token'))
    assert.equal(await key.getAttribute('type'), 'password')
    await key.fill('synthetic-odoo-key')
    await page.getByLabel(labelled('Odoo website address')).fill('https://example.odoo.com/path')
    await page.getByRole('button', { name: 'Save key', exact: true }).click()
    await page.getByText('Enter an HTTPS website address without a path, password or query.').waitFor()
    assert.equal(await page.evaluate(() => window.__appConnectScopeFixture.calls.some((call) => call.path.endsWith('/secret'))), false)
    await page.getByLabel(labelled('Odoo website address')).fill('https://example.odoo.com/')
    await page.getByLabel(labelled('Database name (optional)')).fill('demo-company')
    assert.equal(await page.getByText('Enter an HTTPS website address without a path, password or query.').count(), 0)
    await capture(page, `odoo-masked-key-${width}`)
    await page.getByRole('button', { name: 'Save key', exact: true }).click()
    await page.getByRole('button', { name: 'Done', exact: true }).waitFor()
    const secretCall = await page.evaluate(() => window.__appConnectScopeFixture.calls.find((call) => call.path.endsWith('/secret')))
    assert.deepEqual(secretCall.body, {
      secret: 'synthetic-odoo-key', shared: false,
      connectionFields: { baseUrl: 'https://example.odoo.com', database: 'demo-company' },
    })
    assert.equal(await page.getByText('synthetic-odoo-key', { exact: true }).count(), 0)
    await openKeyForm(page, '&failSecret=1')
    await page.getByLabel(labelled('Odoo website address')).fill('https://example.odoo.com')
    await key.fill('synthetic-odoo-key')
    await page.getByRole('button', { name: 'Save key', exact: true }).click()
    await page.getByRole('alert').filter({ hasText: 'Something went wrong. Try again.' }).waitFor()
    assert.equal(await key.inputValue(), '')
    assert.equal(await page.getByText('The key could not be saved.', { exact: false }).count(), 0)
    assert.equal(await page.getByLabel(labelled('Odoo website address')).inputValue(), 'https://example.odoo.com')
    await capture(page, `odoo-key-retry-${width}`)
    // Freshdesk in Apps: the subdomain above the key, refused when it is more than a subdomain.
    await openKeyForm(page, '', 'freshdesk', 'Freshdesk subdomain')
    const subdomain = page.getByLabel(labelled('Freshdesk subdomain'))
    assert.equal(await subdomain.getAttribute('placeholder'), 'yourcompany')
    await page.getByText('The name at the start of your Freshdesk address, before the first dot.').waitFor()
    await subdomain.fill('acme.freshdesk.com')
    await page.getByLabel(labelled('API key or token')).fill('synthetic-freshdesk-key')
    await page.getByRole('button', { name: 'Save key', exact: true }).click()
    await page.getByText(SUBDOMAIN_REFUSAL, { exact: true }).waitFor()
    assert.equal((await fixtureCalls(page)).some((call) => call.path.endsWith('/secret')), false)
    await capture(page, `freshdesk-key-refused-${width}`)
    await subdomain.fill('Acme')
    await page.getByRole('button', { name: 'Save key', exact: true }).click()
    await page.getByRole('button', { name: 'Done', exact: true }).waitFor()
    assert.deepEqual((await fixtureCalls(page)).find((call) => call.path.endsWith('/secret')).body,
      { secret: 'synthetic-freshdesk-key', shared: false, connectionFields: { subdomain: 'acme' } })

    // Freshdesk in a conversation: the card asks for the same subdomain beside its key.
    await page.goto(`${fixture}?view=request&connector=freshdesk`)
    const card = page.getByTestId('app-setup-key-form')
    await card.waitFor()
    await card.getByLabel(labelled('Freshdesk subdomain')).fill('https://acme')
    await card.getByLabel(labelled('API key or token')).fill('synthetic-card-key')
    await card.getByRole('button', { name: 'Save and verify key', exact: true }).click()
    await card.getByText(SUBDOMAIN_REFUSAL, { exact: true }).waitFor()
    assert.equal((await fixtureCalls(page)).some((call) => call.path.endsWith('/secret')), false)
    await capture(page, `freshdesk-card-refused-${width}`)
    await card.getByLabel(labelled('Freshdesk subdomain')).fill('acme')
    await capture(page, `freshdesk-card-${width}`)
    await card.getByRole('button', { name: 'Save and verify key', exact: true }).click()
    await page.waitForFunction(() => window.__appConnectScopeFixture.calls.some((call) => call.path.endsWith('/secret')))
    assert.deepEqual((await fixtureCalls(page)).find((call) => call.path.endsWith('/secret')).body,
      { secret: 'synthetic-card-key', connectionFields: { subdomain: 'acme' } })

    // The server's refusal of an unreachable address is named beside the field, not above the card.
    await page.goto(`${fixture}?view=request&connector=freshdesk&failSecret=unreachable`)
    await card.getByLabel(labelled('Freshdesk subdomain')).fill('internal')
    await card.getByLabel(labelled('API key or token')).fill('synthetic-card-key')
    await card.getByRole('button', { name: 'Save and verify key', exact: true }).click()
    await card.getByText('Nessie cannot reach this address. Check it and try again.', { exact: true }).waitFor()
    assert.equal(await card.getByLabel(labelled('API key or token')).inputValue(), '')
    assert.equal(await card.getByLabel(labelled('Freshdesk subdomain')).inputValue(), 'internal')

    // Zendesk signs in at the person's own subdomain, asked before the sign-in opens.
    await page.goto(`${fixture}?view=sign-in&connector=zendesk`)
    await page.getByRole('button', { name: 'Connect Zendesk', exact: true }).click()
    const signIn = page.getByTestId('app-setup-sign-in-fields')
    await signIn.waitFor()
    await signIn.getByRole('button', { name: 'Continue to Zendesk sign-in', exact: true }).click()
    await signIn.getByText('Enter this to connect.', { exact: true }).waitFor()
    assert.equal((await fixtureCalls(page)).some((call) => call.path.endsWith('/begin')), false)
    await signIn.getByLabel(labelled('Zendesk subdomain')).fill('acme')
    await capture(page, `zendesk-card-subdomain-${width}`)
    await signIn.getByRole('button', { name: 'Continue to Zendesk sign-in', exact: true }).click()
    await page.getByTestId('app-setup-popup-blocked').waitFor()
    assert.deepEqual((await fixtureCalls(page)).find((call) => call.path.endsWith('/begin')).body,
      { catalogEntryId: 'b0c7e6d2-7e2a-4f1a-9c3e-00000000000a', connectionFields: { subdomain: 'acme' } })
    assert.match(await page.getByRole('link', { name: 'Open sign-in' }).getAttribute('href'),
      /^https:\/\/acme\.zendesk\.com\/oauth\/authorizations\/new/)
    await page.goto(`${fixture}?view=connect&connector=zendesk`)
    await page.getByTestId('app-connect-confirm').click()
    await page.getByText('Enter this to connect.', { exact: true }).waitFor()
    await page.getByLabel(labelled('Zendesk subdomain')).fill('acme')
    await page.getByTestId('app-connect-confirm').click()
    await page.getByTestId('app-connect-popup-blocked').waitFor()
    assert.deepEqual((await fixtureCalls(page)).find((call) => call.path.endsWith('/connect')).body,
      { scopeType: 'user', connectionFields: { subdomain: 'acme' } })

    // WooCommerce: the store's domain and the WordPress user name sit above the application password.
    await openKeyForm(page, '', 'woocommerce', 'Store domain')
    await page.getByText('The user name you sign in to WooCommerce with.', { exact: true }).waitFor()
    await page.getByLabel(labelled('Store domain')).fill('Shop.Example.com')
    await page.getByLabel(labelled('WooCommerce user name')).fill('shop:admin')
    await page.getByLabel(labelled('API key or token')).fill('abcd efgh ijkl mnop')
    await page.getByRole('button', { name: 'Save key', exact: true }).click()
    await page.getByText('Enter the user name on one line, without a colon.', { exact: true }).waitFor()
    assert.equal((await fixtureCalls(page)).some((call) => call.path.endsWith('/secret')), false)
    await capture(page, `woocommerce-key-refused-${width}`)
    await page.getByLabel(labelled('WooCommerce user name')).fill('Shop Admin')
    await capture(page, `woocommerce-key-${width}`)
    await page.getByRole('button', { name: 'Save key', exact: true }).click()
    await page.getByRole('button', { name: 'Done', exact: true }).waitFor()
    assert.deepEqual((await fixtureCalls(page)).find((call) => call.path.endsWith('/secret')).body,
      { secret: 'abcd efgh ijkl mnop', shared: false,
        connectionFields: { storeDomain: 'shop.example.com', userName: 'Shop Admin' } })

    // QuickBooks Online: the company id is asked before the Intuit sign-in, and only digits pass.
    await page.goto(`${fixture}?view=connect&connector=quickbooks-online`)
    await page.getByTestId('app-connect-confirm').click()
    await page.getByText('Enter this to connect.', { exact: true }).waitFor()
    const companyId = page.getByLabel(labelled('QuickBooks Online company ID'))
    assert.equal(await companyId.getAttribute('placeholder'), '9130355377388236')
    await page.getByText('The number QuickBooks Online shows as your company ID, such as 9130355377388236.',
      { exact: true }).waitFor()
    await companyId.fill('acme/123')
    await page.getByTestId('app-connect-confirm').click()
    await page.getByText('Enter only the company ID, such as 9130355377388236.', { exact: true }).waitFor()
    assert.equal((await fixtureCalls(page)).some((call) => call.path.endsWith('/connect')), false)
    await companyId.fill('123145')
    await capture(page, `quickbooks-company-id-${width}`)
    await page.getByTestId('app-connect-confirm').click()
    await page.getByTestId('app-connect-popup-blocked').waitFor()
    assert.deepEqual((await fixtureCalls(page)).find((call) => call.path.endsWith('/connect')).body,
      { scopeType: 'user', connectionFields: { companyId: '123145' } })

    // ServiceNow is a remote MCP server at the person's own instance: Apps asks for the
    // instance and the server name before connecting, and refuses a value that moves the address.
    await page.goto(`${fixture}?view=connect&connector=servicenow`)
    const snInstance = page.getByLabel(labelled('ServiceNow subdomain'))
    const snServer = page.getByLabel(labelled('ServiceNow MCP server name'))
    await snInstance.waitFor()
    assert.equal(await snInstance.getAttribute('placeholder'), 'acme')
    assert.equal(await snServer.getAttribute('placeholder'), 'now-assist-mcp')
    await page.getByText('The name at the start of your ServiceNow address, before the first dot.', { exact: true }).waitFor()
    await page.getByText('The name of the MCP server you set up in ServiceNow, such as now-assist-mcp.', { exact: true })
      .waitFor()
    await page.getByTestId('app-connect-confirm').click()
    await page.getByText('Enter this to connect.', { exact: true }).first().waitFor()
    await snInstance.fill('acme.service-now.com')
    await snServer.fill('now-assist/mcp')
    await page.getByTestId('app-connect-confirm').click()
    await page.getByText(SUBDOMAIN_REFUSAL, { exact: true }).waitFor()
    await page.getByText(SERVER_NAME_REFUSAL, { exact: true }).waitFor()
    assert.equal((await fixtureCalls(page)).some((call) => call.path.endsWith('/connect')), false)
    await capture(page, `servicenow-connect-refused-${width}`)
    await snInstance.fill('Acme')
    await snServer.fill('now-assist-mcp')
    await capture(page, `servicenow-connect-dialog-${width}`)
    await page.getByTestId('app-connect-confirm').click()
    await page.getByTestId('app-connect-popup-blocked').waitFor()
    // A connector from Nessie's manifest says Nessie reviewed it, not that the community listed it.
    await page.getByText('Published by ServiceNow · reviewed by Nessie', { exact: true }).first().waitFor()
    assert.equal(await page.getByText('community-listed', { exact: false }).count(), 0)
    assert.deepEqual((await fixtureCalls(page)).find((call) => call.path.endsWith('/connect')).body,
      { scopeType: 'user', connectionFields: SERVICENOW_FIELDS })
    assert.match(await page.getByRole('link', { name: 'Open sign-in' }).getAttribute('href'),
      /^https:\/\/acme\.service-now\.com\//)
    // An existing connection at another address is named as that, not as a bad address.
    await page.goto(`${fixture}?view=connect&connector=servicenow&failConnect=different`)
    await snInstance.fill('acme')
    await snServer.fill('now-assist-mcp')
    await page.getByTestId('app-connect-confirm').click()
    await page.getByText('ServiceNow is already connected here at a different address. To use this one, remove that '
      + 'connection in Apps, then connect again.', { exact: true }).waitFor()
    await capture(page, `servicenow-connect-different-${width}`)

    // In a conversation the card asks for the same two fields before the sign-in.
    await page.goto(`${fixture}?view=sign-in&connector=servicenow`)
    await page.getByRole('button', { name: 'Connect ServiceNow', exact: true }).click()
    const snCard = page.getByTestId('app-setup-sign-in-fields')
    await snCard.waitFor()
    await snCard.getByLabel(labelled('ServiceNow subdomain')).fill('acme')
    await snCard.getByLabel(labelled('ServiceNow MCP server name')).fill('now-assist-mcp')
    await capture(page, `servicenow-card-${width}`)
    await snCard.getByRole('button', { name: 'Continue to ServiceNow sign-in', exact: true }).click()
    await page.getByTestId('app-setup-popup-blocked').waitFor()
    assert.deepEqual((await fixtureCalls(page)).find((call) => call.path.endsWith('/begin')).body,
      { catalogEntryId: 'b0c7e6d2-7e2a-4f1a-9c3e-0000000000a1', connectionFields: SERVICENOW_FIELDS })
    await page.goto(`${fixture}?view=sign-in&connector=servicenow&failConnect=different`)
    await page.getByRole('button', { name: 'Connect ServiceNow', exact: true }).click()
    await snCard.getByLabel(labelled('ServiceNow subdomain')).fill('acme')
    await snCard.getByLabel(labelled('ServiceNow MCP server name')).fill('now-assist-mcp')
    await snCard.getByRole('button', { name: 'Continue to ServiceNow sign-in', exact: true }).click()
    const different = snCard.getByText('ServiceNow is already connected here at a different address. Enter that '
      + 'address, or remove the other connection in Apps first.', { exact: true })
    await different.waitFor()
    // One fact about the whole address, said once rather than under every field.
    assert.equal(await different.count(), 1)
    await capture(page, `servicenow-card-different-${width}`)

    // ServiceNow registers no client for Nessie: Apps asks for the person's own app after the
    // address, with the redirect URI to register and the address already filled in.
    const OWN_CLIENT_DETAIL = 'Create a web app in ServiceNow’s developer portal with the redirect URI below, then '
      + 'paste its client ID and secret here.'
    await page.goto(`${fixture}?view=connect&connector=servicenow&ownClient=1`, { waitUntil: 'domcontentloaded' })
    await snInstance.fill('acme')
    await snServer.fill('now-assist-mcp')
    await page.getByTestId('app-connect-confirm').click()
    const ownClient = page.getByTestId('app-connect-own-client')
    await ownClient.waitFor()
    await page.getByText(OWN_CLIENT_DETAIL, { exact: true }).waitFor()
    await ownClient.getByText('https://api.nessie.works/api/mcp/oauth/callback').waitFor()
    assert.equal(await ownClient.getByLabel(labelled('ServiceNow subdomain')).inputValue(), 'acme')
    assert.equal(await ownClient.getByLabel(labelled('ServiceNow MCP server name')).inputValue(), 'now-assist-mcp')
    await ownClient.getByRole('button', { name: 'Save and connect', exact: true }).click()
    assert.equal(await ownClient.getByText('Required', { exact: false }).count() > 0, true)
    assert.equal((await fixtureCalls(page)).some((call) => call.path.endsWith('/client')), false)
    await ownClient.getByLabel(labelled('Client ID')).fill('synthetic-servicenow-client')
    await ownClient.getByLabel(labelled('Client secret')).fill('synthetic-servicenow-secret')
    assert.equal(await ownClient.getByLabel(labelled('Client secret')).getAttribute('type'), 'password')
    await page.getByText('Nessie keeps the secret encrypted and never shows it again.', { exact: true }).waitFor()
    await capture(page, `own-client-dialog-${width}`)
    await ownClient.getByRole('button', { name: 'Save and connect', exact: true }).click()
    await page.getByTestId('app-connect-popup-blocked').waitFor()
    assert.deepEqual((await fixtureCalls(page)).find((call) => call.path.endsWith('/client')),
      { path: '/api/v1/integrations/app-connections/33333333-3333-3333-3333-333333333333/client', body: {
        clientId: 'synthetic-servicenow-client', clientSecret: 'synthetic-servicenow-secret',
        connectionFields: SERVICENOW_FIELDS } })
    assert.match(await page.getByRole('link', { name: 'Open sign-in' }).getAttribute('href'),
      /^https:\/\/acme\.service-now\.com\/oauth_auth\.do/)
    assert.equal(await page.getByText('synthetic-servicenow-secret', { exact: true }).count(), 0)

    await page.goto(`${fixture}?view=connect&connector=shopify-admin`)
    await page.getByTestId('app-connect-confirm').click()
    await page.getByTestId('connection-field-store').fill('demo-shop')
    await page.getByTestId('app-connect-confirm').click()
    const shopifyClient = page.getByTestId('app-connect-own-client')
    assert.equal(await shopifyClient.getByTestId('connection-field-store').inputValue(), 'demo-shop')
    assert.equal(await page.getByTestId('app-setup-redirect-uri').count(), 0)
    await capture(page, `shopify-admin-setup-${width}`)
    await shopifyClient.getByLabel(labelled('Client ID')).fill('shopify-test-id')
    await shopifyClient.getByLabel(labelled('Client secret')).fill('shopify-test-secret')
    await shopifyClient.getByRole('button', { name: 'Save and connect', exact: true }).click()
    await page.getByRole('button', { name: 'Done', exact: true }).waitFor()
    assert.deepEqual((await fixtureCalls(page)).find((call) => call.path.endsWith('/client')).body,
      { clientId: 'shopify-test-id', clientSecret: 'shopify-test-secret', connectionFields: { store: 'demo-shop' } })

    // MongoDB Atlas signs in with a service account: the same form, no redirect URI, no sign-in window.
    await page.goto(`${fixture}?view=connect&connector=mongodb-atlas`)
    await page.getByTestId('app-connect-confirm').click()
    const atlasClient = page.getByTestId('app-connect-own-client')
    await atlasClient.waitFor()
    await page.getByText('Create a service account in MongoDB Atlas for Nessie, then paste its client ID and secret '
      + 'here. Nessie signs in with it by itself; no sign-in window opens.', { exact: true }).waitFor()
    assert.equal(await page.getByTestId('app-setup-redirect-uri').count(), 0)
    await atlasClient.getByLabel(labelled('Client ID')).fill('mdb_sa_id_synthetic')
    await atlasClient.getByLabel(labelled('Client secret')).fill('mdb_sa_sk_synthetic')
    await capture(page, `service-account-dialog-${width}`)
    await atlasClient.getByRole('button', { name: 'Save and connect', exact: true }).click()
    await page.getByRole('button', { name: 'Done', exact: true }).waitFor()
    assert.deepEqual((await fixtureCalls(page)).find((call) => call.path.endsWith('/client')).body,
      { clientId: 'mdb_sa_id_synthetic', clientSecret: 'mdb_sa_sk_synthetic' })

    // The card asks for the same app in the same form, its words naming the agent.
    await page.goto(`${fixture}?view=request&connector=servicenow&ownClient=1`)
    const cardClient = page.getByTestId('app-setup-own-app')
    await cardClient.waitFor()
    await page.getByText(OWN_CLIENT_DETAIL, { exact: true }).waitFor()
    await page.getByTestId('app-setup-redirect-uri').waitFor()
    await cardClient.getByLabel(labelled('ServiceNow subdomain')).fill('acme')
    await cardClient.getByLabel(labelled('ServiceNow MCP server name')).fill('now-assist-mcp')
    await cardClient.getByLabel(labelled('Client ID')).fill('synthetic-servicenow-client')
    await cardClient.getByLabel(labelled('Client secret')).fill('synthetic-servicenow-secret')
    await cardClient.getByText('Fixture researcher never sees the secret and it is not kept in this chat.',
      { exact: true }).waitFor()
    await capture(page, `own-client-card-${width}`)
    await cardClient.getByRole('button', { name: 'Save and connect', exact: true }).click()
    await page.waitForFunction(() => window.__appConnectScopeFixture.calls.some((call) => call.path.endsWith('/client')))
    assert.deepEqual((await fixtureCalls(page)).find((call) => call.path.endsWith('/client')).body, {
      clientId: 'synthetic-servicenow-client', clientSecret: 'synthetic-servicenow-secret',
      connectionFields: SERVICENOW_FIELDS })

    // n8n signs in with a key: its address is asked first, then shown filled beside the key.
    await page.goto(`${fixture}?view=connect&connector=n8n`)
    await page.getByLabel(labelled('n8n server name')).fill('Automation.Example.com')
    await page.getByTestId('app-connect-confirm').click()
    await page.getByRole('button', { name: 'Add the key', exact: true }).click()
    await page.getByLabel(labelled('API key or token')).fill('synthetic-n8n-token')
    assert.equal(await page.getByLabel(labelled('n8n server name')).inputValue(), 'Automation.Example.com')
    await page.getByRole('button', { name: 'Save key', exact: true }).click()
    await page.getByRole('button', { name: 'Done', exact: true }).waitFor()
    const n8nCalls = await fixtureCalls(page)
    assert.deepEqual(n8nCalls.find((call) => call.path.endsWith('/connect')).body,
      { scopeType: 'user', connectionFields: { instanceHost: 'automation.example.com' } })
    assert.deepEqual(n8nCalls.find((call) => call.path.endsWith('/secret')).body,
      { secret: 'synthetic-n8n-token', shared: false, connectionFields: { instanceHost: 'automation.example.com' } })

    // Twilio: the Account SID is the sign-in name and the address, so it is checked before anything is sent.
    await openKeyForm(page, '', 'twilio', 'Twilio account ID')
    const accountSid = page.getByLabel(labelled('Twilio account ID'))
    assert.equal(await accountSid.getAttribute('placeholder'), 'AC0123456789abcdef0123456789abcdef')
    await accountSid.fill('AC12:34')
    await page.getByLabel(labelled('API key or token')).fill('synthetic-twilio-token')
    await page.getByRole('button', { name: 'Save key', exact: true }).click()
    await page.getByText('Enter only the account ID, such as AC0123456789abcdef0123456789abcdef.', { exact: true })
      .waitFor()
    assert.equal((await fixtureCalls(page)).some((call) => call.path.endsWith('/secret')), false)
    await accountSid.fill('AC0123456789abcdef0123456789abcdef')
    await capture(page, `twilio-key-${width}`)
    await page.getByRole('button', { name: 'Save key', exact: true }).click()
    await page.getByRole('button', { name: 'Done', exact: true }).waitFor()
    assert.deepEqual((await fixtureCalls(page)).find((call) => call.path.endsWith('/secret')).body,
      { secret: 'synthetic-twilio-token', shared: false,
        connectionFields: { accountSid: 'AC0123456789abcdef0123456789abcdef' } })

    // WhatsApp Business: the sending number's id and the account's id, both above the token.
    await openKeyForm(page, '', 'whatsapp-business', 'WhatsApp Business phone number ID')
    await page.getByText('The ID WhatsApp Business shows for the phone number, not the number itself, such as '
      + '106540352242922.', { exact: true }).waitFor()
    await page.getByLabel(labelled('WhatsApp Business phone number ID')).fill('+420 601 234 567')
    await page.getByLabel(labelled('WhatsApp Business account ID')).fill('102290129340398')
    await page.getByLabel(labelled('API key or token')).fill('synthetic-system-user-token')
    await page.getByRole('button', { name: 'Save key', exact: true }).click()
    await page.getByText('Enter only the phone number ID, such as 106540352242922.', { exact: true }).waitFor()
    assert.equal((await fixtureCalls(page)).some((call) => call.path.endsWith('/secret')), false)
    await page.getByLabel(labelled('WhatsApp Business phone number ID')).fill('106540352242922')
    await capture(page, `whatsapp-key-${width}`)
    await page.getByRole('button', { name: 'Save key', exact: true }).click()
    await page.getByRole('button', { name: 'Done', exact: true }).waitFor()
    assert.deepEqual((await fixtureCalls(page)).find((call) => call.path.endsWith('/secret')).body,
      { secret: 'synthetic-system-user-token', shared: false,
        connectionFields: { phoneNumberId: '106540352242922', businessAccountId: '102290129340398' } })
    // The same fields on the conversation card.
    await page.goto(`${fixture}?view=request&connector=whatsapp-business`)
    const whatsappCard = page.getByTestId('app-setup-key-form')
    await whatsappCard.getByLabel(labelled('WhatsApp Business phone number ID')).fill('106540352242922')
    await whatsappCard.getByLabel(labelled('WhatsApp Business account ID')).fill('102290129340398')
    await capture(page, `whatsapp-card-${width}`)
    await whatsappCard.getByLabel(labelled('API key or token')).fill('synthetic-card-token')
    await whatsappCard.getByRole('button', { name: 'Save and verify key', exact: true }).click()
    await page.waitForFunction(() => window.__appConnectScopeFixture.calls.some((call) => call.path.endsWith('/secret')))
    assert.deepEqual((await fixtureCalls(page)).find((call) => call.path.endsWith('/secret')).body,
      { secret: 'synthetic-card-token',
        connectionFields: { phoneNumberId: '106540352242922', businessAccountId: '102290129340398' } })

    // Google Ads: the manager account is optional, written with or without Google's hyphens.
    await page.goto(`${fixture}?view=connect&connector=google-ads`)
    const manager = page.getByLabel(labelled('Google Ads manager account ID (optional)'))
    await manager.waitFor()
    assert.equal(await manager.getAttribute('placeholder'), '1234567890')
    await manager.fill('123-456-7890')
    await capture(page, `google-ads-connect-${width}`)
    await page.getByTestId('app-connect-confirm').click()
    await page.getByTestId('app-connect-popup-blocked').waitFor()
    assert.deepEqual((await fixtureCalls(page)).find((call) => call.path.endsWith('/connect')).body,
      { scopeType: 'user', connectionFields: { loginCustomerId: '1234567890' } })
    assert.match(await page.getByRole('link', { name: 'Open sign-in' }).getAttribute('href'),
      /^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth\?access_type=offline&prompt=consent/)
    await page.goto(`${fixture}?view=connect&connector=google-ads`)
    await page.getByTestId('app-connect-confirm').click()
    await page.getByTestId('app-connect-popup-blocked').waitFor()
    assert.deepEqual((await fixtureCalls(page)).find((call) => call.path.endsWith('/connect')).body,
      { scopeType: 'user', connectionFields: {} })

    await page.goto(`${fixture}?view=connect&connector=google-analytics`)
    await page.getByTestId('app-connect-confirm').click()
    await page.getByTestId('app-connect-popup-blocked').waitFor()
    assert.match(await page.getByRole('link', { name: 'Open sign-in' }).getAttribute('href'), /^https:\/\/accounts\.google\.com\//)
    assert.equal(await page.getByLabel(labelled('API key or token')).count(), 0)
    await context.close()
  }
  console.log('Verified connector shelf and its store group, built-in trust wording, the Slack card and page with '
    + 'posting off and on, Odoo, Freshdesk, '
    + 'Zendesk, WooCommerce, QuickBooks Online, ServiceNow, n8n, Twilio, WhatsApp Business and Google Ads connection '
    + `fields, and the Google OAuth doorway passed at ${widths.join(' and ')} px.`)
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
