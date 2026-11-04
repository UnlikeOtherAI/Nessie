// Real admin screens with HTTP fixtures. Never connects a CRM or sends customer data.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { createCommsFixtures } from '../comms/fixtures.mjs'
import { createCommsPage } from '../comms/page.mjs'
import { clientImportFixture } from '../comms/client-import-fixture.mjs'
import { openAdd, words } from '../comms/client-import-steps.mjs'
import { createSyncFixture } from '../hubspot-sync/fixtures.mjs'
import { settled } from '../deepcrm-tools/helpers.mjs'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'

const sourceRevision = process.env.CRM_STORAGE_SOURCE_REVISION ?? 'not-recorded'
const before = process.env.CRM_STORAGE_REVISION === 'before'
const output = resolve(process.env.CRM_STORAGE_SHOTS_DIR ?? '../artifacts/crm-storage')
const json = (route, data) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data }) })
const fixture = (empty = false, mode = 'ready') => {
  const base = createCommsFixtures()
  const writes = []
  return { ...base, writes, respond: async (route, request) => {
    const path = new URL(request.url()).pathname
    if (path === '/api/comms/providers') return json(route, { providers: [] })
    if (path === '/api/accounts') return json(route, { accounts: [] })
    if (request.method() !== 'GET') writes.push({ path, method: request.method() })
    if (path === '/api/comms/crm-authorities') return json(route, {
      catalogEntryId: base.ids.endpoint, deepCrmAvailable: true,
      teams: [{ id: base.ids.team, name: 'Support', externalOrgId: 'uoa-org',
        externalTeamId: mode === 'unbound' ? null : 'uoa-team', canConfigure: mode !== 'member' }],
      authorities: mode === 'unbound' ? [] : [{
        teamId: base.ids.team, externalOrgId: 'uoa-org', externalTeamId: 'uoa-team', provider: 'deepcrm',
        providerAccountId: null, objectType: 'person', displayNameAttribute: 'name', emailAttribute: 'emails', phoneAttribute: 'phones' }],
    })
    if (path === '/api/integrations/products') return json(route, [{ slug: 'deep-crm', name: 'DeepCRM', surfaces: [],
      crm: { state: 'ready', crmSettingsPath: '/comms/crm-settings', toolCount: 75, explicitCount: 28, groupCount: 8,
        health: { at: '2026-11-04T10:00:00Z', reason: null, state: 'ok' }, lastSyncedAt: '2026-11-04T10:00:00Z',
        viewer: { canConfigure: mode !== 'member', role: mode === 'member' ? 'member' : 'owner', signedIn: true } },
    }])
    if (empty && path === '/api/comms/endpoints') return json(route, { endpoints: [], availableMailboxes: [] })
    if (path === '/api/auth/me') return base.respond({ fulfill: (response) => {
      const body = JSON.parse(response.body)
      body.data.user.superAdmin = true
      return route.fulfill({ ...response, body: JSON.stringify(body) })
    } }, request)
    return base.respond(route, request)
  } }
}

await mkdir(output, { recursive: true })
console.log(`CRM storage: starting ${before ? 'base' : 'final'} at ${sourceRevision}`)
const server = await startAdmin()
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
const evidence = []
try {
  await warmAdmin(browser, '/comms/crm-settings')
  for (const [device, width, height] of [['desktop', 1280, 1000], ['phone', 390, 844]]) {
    const f = fixture()
    const { page, context } = await createCommsPage(browser, f, width, height)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    const shot = async (name, target = page) => {
      await settled(target)
      await target.screenshot({ path: resolve(output, `${name}-${device}.png`), fullPage: true })
      evidence.push({ name, device, width, height, sourceRevision, revision: before ? 'before' : 'after' })
      console.log(`Captured ${name} ${device}`)
    }
    try {
      await page.goto(`${adminUrl}/comms/crm-settings`)
      await page.getByText('Record field names', { exact: true }).waitFor()
      await page.getByTestId('deep-crm-team-controls').waitFor()
      if (!before) {
        assert.equal(await page.getByRole('radio', { name: 'HubSpot', exact: true }).count(), 0)
        assert.equal(await page.getByRole('button', { name: 'Connect HubSpot', exact: true }).count(), 0)
        await page.getByText(/DeepCRM stores this team/).first().waitFor()
        assert.equal(f.writes.filter((call) => call.path.includes('crm-authorities')).length, 0)
      }
      await shot('crm-settings')
      if (!await page.getByRole('textbox', { name: 'Email attribute (optional)', exact: true }).isVisible()) {
        await page.getByText('Record field names', { exact: true }).click()
      }
      assert.equal(await page.getByRole('textbox', { name: 'Email attribute (optional)', exact: true }).inputValue(), 'emails')
      await shot('crm-mapping')
      await page.goto(`${adminUrl}${device === 'phone' ? '/settings' : '/settings/accounts?tab=apps'}`)
      await page.getByRole('navigation').first().waitFor()
      if (device === 'desktop') await page.getByRole('heading', { name: 'Connected accounts', exact: true }).waitFor()
      else await page.getByRole('link', { name: 'Appearance', exact: true }).waitFor()
      if (!before) assert.equal(await page.locator('a[href="/settings/hubspot"]').count(), 0)
      await shot('your-settings')
      await page.goto(`${adminUrl}/admin/apps`)
      await page.getByRole('heading', { name: 'Apps', exact: true }).waitFor()
      if (!before) assert.equal(await page.locator('a[href="/admin/personal/hubspot"]').count(), 0)
      assert.deepEqual(errors, [])
    } catch (error) {
      await shot('failure')
      console.error({ url: page.url(), errors, body: (await page.locator('body').innerText()).slice(0, 4000) })
      throw error
    } finally { await context.close() }

    for (const mode of ['member', 'unbound']) {
      const variant = await createCommsPage(browser, fixture(false, mode), width, height)
      try {
        await variant.page.goto(`${adminUrl}/comms/crm-settings`)
        if (before && mode === 'unbound') await variant.page.locator('input[value="deepcrm"]').check()
        await variant.page.getByText('Record field names', { exact: true }).waitFor()
        if (mode !== 'unbound') await variant.page.getByTestId('deep-crm-team-controls').waitFor()
        await shot(`crm-settings-${mode}`, variant.page)
      } finally { await variant.context.close() }
    }

    const setup = await createCommsPage(browser, fixture(true), width, height)
    try {
      await setup.page.goto(`${adminUrl}/comms/dashboard`)
      await setup.page.getByTestId('clients-intro').waitFor()
      await setup.page.getByTestId('clients-setup-guide').waitFor({ state: 'attached' })
      await shot('clients-intro', setup.page)
      await setup.page.getByTestId('clients-intro-start').click()
      await setup.page.getByTestId('clients-setup-guide').waitFor()
      if (!before) assert.equal(await setup.page.getByTestId('clients-setup-records').count(), 0)
      await shot('clients-setup', setup.page)
      const helpHeading = setup.page.getByText('Who does what', { exact: true })
      if (!await helpHeading.isVisible()) {
        await setup.page.getByRole('button', { name: /help|assistant/i }).first().click()
      }
      await helpHeading.waitFor()
      await shot('clients-help', setup.page)
    } finally { await setup.context.close() }

    const imp = await createCommsPage(browser, clientImportFixture(createCommsFixtures), width, height)
    try {
      const dialog = await openAdd(imp.page, adminUrl)
      await dialog.getByRole('tab', { name: words().add.ways.import, exact: true }).click()
      await dialog.getByRole('radio', { name: 'LinkedIn', exact: true }).waitFor()
      if (!before) assert.equal(await dialog.getByRole('radio', { name: 'HubSpot', exact: true }).count(), 0)
      await shot('contact-import', imp.page)
    } finally { await imp.context.close() }

    for (const scenario of ['app', 'access']) {
      for (const viewer of ['owner', 'member']) {
        const fixtureContext = await browser.newContext({ locale: 'en-GB', viewport: { width, height } })
        try {
          await fixtureContext.route('**/api/**', (route) => route.fulfill({
            status: 404, contentType: 'application/json', body: '{"error":{"message":"Unexpected fixture request"}}',
          }))
          const fixturePage = await fixtureContext.newPage()
          await fixturePage.goto(`${adminUrl}/e2e/deepcrm-tools/index.html?scenario=${scenario}&viewer=${viewer}`
            + '&state=not_selected&teams=0', { timeout: 180_000 })
          await fixturePage.locator('[data-ready="true"]').waitFor({ timeout: 60_000 })
          const target = fixturePage.getByTestId(scenario === 'app'
            ? 'deep-crm-team-controls' : 'agent-access-deep-crm-doorway')
          await target.waitFor()
          await target.scrollIntoViewIfNeeded()
          if (!before) assert.match(await target.innerText(), /check.*connection/i)
          await shot(`deepcrm-${scenario}-${viewer}`, fixturePage)
        } finally { await fixtureContext.close() }
      }
    }

    const legacy = await createCommsPage(browser, createSyncFixture(), width, height)
    try {
      await legacy.page.goto(`${adminUrl}/settings/hubspot`)
      if (before) await legacy.page.getByRole('heading', { name: /HubSpot/ }).waitFor()
      else {
        await legacy.page.waitForURL((url) => url.pathname === '/admin/apps')
        await legacy.page.getByRole('heading', { name: 'Apps', exact: true }).waitFor()
      }
      await shot('legacy-hubspot-address', legacy.page)
    } finally { await legacy.context.close() }
  }
  await writeFile(resolve(output, 'coverage.json'), JSON.stringify(evidence, null, 2))
  console.log(`CRM storage: ${evidence.length} desktop/phone captures passed (${before ? 'base' : 'final'}).`)
} finally {
  await browser.close()
  await server.stop()
}
