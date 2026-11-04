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
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'

const before = process.env.CRM_STORAGE_REVISION === 'before'
const output = resolve(process.env.CRM_STORAGE_SHOTS_DIR ?? '../artifacts/crm-storage')
const json = (route, data) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data }) })
const fixture = (empty = false) => {
  const base = createCommsFixtures()
  const writes = []
  return { ...base, writes, respond: async (route, request) => {
    const path = new URL(request.url()).pathname
    if (request.method() !== 'GET') writes.push({ path, method: request.method() })
    if (path === '/api/comms/crm-authorities') return json(route, {
      catalogEntryId: base.ids.endpoint, deepCrmAvailable: true,
      teams: [{ id: base.ids.team, name: 'Support', externalOrgId: 'uoa-org', externalTeamId: 'uoa-team', canConfigure: true }],
      authorities: [{ teamId: base.ids.team, externalOrgId: 'uoa-org', externalTeamId: 'uoa-team', provider: 'deepcrm',
        providerAccountId: null, objectType: 'person', displayNameAttribute: 'name', emailAttribute: 'emails', phoneAttribute: 'phones' }],
    })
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
const server = await startAdmin()
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
const evidence = []
try {
  await warmAdmin(browser, '/comms/crm-settings')
  for (const [device, width, height] of [['desktop', 1440, 1000], ['phone', 390, 844]]) {
    const f = fixture()
    const { page, context } = await createCommsPage(browser, f, width, height)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    const shot = async (name, target = page) => {
      await target.screenshot({ path: resolve(output, `${name}-${device}.png`), fullPage: true })
      evidence.push({ name, device, revision: before ? 'before' : 'after' })
    }
    try {
      await page.goto(`${adminUrl}/comms/crm-settings`)
      await page.getByText('Record field names', { exact: true }).waitFor()
      if (!before) {
        assert.equal(await page.getByRole('radio', { name: 'HubSpot', exact: true }).count(), 0)
        assert.equal(await page.getByRole('button', { name: 'Connect HubSpot', exact: true }).count(), 0)
        await page.getByText(/DeepCRM stores this team/).first().waitFor()
        assert.equal(f.writes.filter((call) => call.path.includes('crm-authorities')).length, 0)
      }
      await shot('crm-settings')
      await page.goto(`${adminUrl}/settings`)
      await page.getByRole('navigation').first().waitFor()
      if (!before) assert.equal(await page.locator('a[href="/settings/hubspot"]').count(), 0)
      await shot('your-settings')
      await page.goto(`${adminUrl}/admin/apps`)
      await page.getByRole('heading', { name: 'Apps', exact: true }).waitFor()
      if (!before) assert.equal(await page.locator('a[href="/admin/personal/hubspot"]').count(), 0)
      await shot('apps-navigation')
      assert.deepEqual(errors, [])
    } finally { await context.close() }

    const setup = await createCommsPage(browser, fixture(true), width, height)
    try {
      await setup.page.goto(`${adminUrl}/comms/dashboard`)
      await setup.page.getByTestId('clients-intro').waitFor()
      await shot('clients-intro', setup.page)
      await setup.page.getByTestId('clients-intro-start').click()
      await setup.page.getByTestId('clients-setup-guide').waitFor()
      if (!before) assert.equal(await setup.page.getByTestId('clients-setup-records').count(), 0)
      await shot('clients-setup', setup.page)
    } finally { await setup.context.close() }

    const imp = await createCommsPage(browser, clientImportFixture(createCommsFixtures), width, height)
    try {
      const dialog = await openAdd(imp.page, adminUrl)
      await dialog.getByRole('tab', { name: words().add.ways.import, exact: true }).click()
      await dialog.getByRole('radio', { name: 'LinkedIn', exact: true }).waitFor()
      if (!before) assert.equal(await dialog.getByRole('radio', { name: 'HubSpot', exact: true }).count(), 0)
      await shot('contact-import', imp.page)
    } finally { await imp.context.close() }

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
