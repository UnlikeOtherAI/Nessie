import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'
import { createCommsPage } from '../comms/page.mjs'
import { createServicesFixtures, svcIds, NOW } from '../clients-services/fixtures.mjs'
import { createProfileFixture } from './profile-fixture.mjs'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'

const contextMode = process.env.CRM_SETUP_CONTEXT === '1'
const expectedContext = process.env.CRM_SETUP_EXPECT_CONTEXT !== '0'
const withContext = contextMode || process.env.CRM_SETUP_INCLUDE_CONTEXT === '1'
const fixed = process.env.CRM_SETUP_EXPECT_FIXED !== '0'
const shots = process.env.CRM_SETUP_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'crm-setup-review')
const json = (route, data, status = 200) => route.fulfill({ contentType: 'application/json', status,
  body: JSON.stringify({ data }) })
const fixtureFor = () => {
  const services = createServicesFixtures()
  const crm = createProfileFixture('deepcrm')
  const savedService = services.services(services.emailId).find(row => row.id === svcIds.order)
  if (withContext && expectedContext) Object.assign(savedService,
    { connectorContext: { instanceId: svcIds.instance, appKey: 'orders', appName: 'Orders',
      accountName: 'Team orders account' } })
  const personFields = crm.fields.get(crm.objects.person)
  personFields.push({ ...personFields[1], key: 'favorite_drink', label: 'Favourite drink', type: 'text' },
    { ...personFields[1], key: 'opaque', label: 'Native JSON', type: 'json' })
  const template = { id: svcIds.book, name: 'Coffee updates', purpose: 'service', defaultLanguage: 'en',
    mergeFields: [], archivedAt: null, createdAt: NOW, updatedAt: NOW, variants: [] }
  const updates = []
  let schemaFails = false
  return { services, crm, template, updates, failSchema: (value) => { schemaFails = value },
    respond: async (route, request) => {
      const url = new URL(request.url()), path = url.pathname
      if (path === '/api/apps') return json(route, { apps: [
        { id: svcIds.order, slug: 'orders', displayName: 'Orders' },
        { id: svcIds.hours, slug: 'other', displayName: 'Other app' },
      ] })
      if (path.startsWith('/api/apps/') && path.endsWith('/other')) await new Promise(resolve => setTimeout(resolve, 500))
      if (path.startsWith('/api/apps/')) return json(route, { connections: path.endsWith('/orders')
        ? [{ id: svcIds.instance, displayName: 'Team orders account' }]
        : [{ id: svcIds.hours, displayName: 'Other account' }], capabilities: { tools: [
        { name: 'orders_get', description: 'Read an order' },
        { name: 'shipments_track', description: 'Track its delivery' },
      ] } })
      if (path === '/api/comms/outreach/templates') return json(route, { templates: [template] })
      if (path === `/api/comms/outreach/templates/${template.id}`) {
        if (request.method() === 'PATCH') {
          const patch = request.postDataJSON()
          updates.push(patch)
          Object.assign(template, patch)
        }
        return json(route, { template })
      }
      if (path.startsWith('/api/comms/crm-records/') && path.endsWith('/schema') && schemaFails)
        return json(route, null, 503)
      if (path === '/api/comms/crm-authorities' || path.startsWith('/api/comms/crm-records/'))
        return crm.respond(route, request)
      return services.respond(route, request)
    },
  }
}

const walk = async (browser, width) => {
  const fixture = fixtureFor()
  const { page, context } = await createCommsPage(browser, fixture, width, 900)
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  const capture = async (state, target) => {
    if (contextMode && state !== 'connector-open') return
    if (process.env.CRM_SETUP_FINAL === '1' && state === 'connector-inspect') return
    await target.evaluate((element) => element.scrollIntoView({ block: 'start' }))
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(200)
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), state)
    await page.screenshot({ path: join(shots, `${contextMode ? (expectedContext ? 'after-context' : 'before-context') : (fixed ? 'after' : 'before')}-${state}-${width}.png`), fullPage: true })
  }
  try {
    await page.goto(`${adminUrl}/comms/accounts/${fixture.services.emailId}`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Edit Check an order', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('App', { exact: true }).waitFor()
    if (withContext && expectedContext) {
      assert.equal(await dialog.getByLabel('App', { exact: true }).inputValue(), 'orders')
      await dialog.getByRole('checkbox', { name: 'orders_get', exact: false }).waitFor()
      assert.equal(await dialog.getByLabel('Account', { exact: true }).locator('option:checked').innerText(), 'Team orders account')
    }
    await capture('connector-open', dialog.getByLabel('App', { exact: true }))
    const saved = fixture.services.services(fixture.services.emailId).find((row) => row.id === svcIds.order)
    await dialog.getByLabel('App', { exact: true }).selectOption('orders')
    await dialog.getByRole('checkbox', { name: 'orders_get', exact: false }).waitFor()
    if (fixed) {
      assert.equal(await dialog.getByLabel('Account', { exact: true }).inputValue(), svcIds.instance)
      assert(await dialog.getByRole('checkbox', { name: 'orders_get', exact: false }).isChecked())
      assert(await dialog.getByRole('checkbox', { name: 'shipments_track', exact: false }).isChecked())
    } else {
      assert.equal(await dialog.getByLabel('Account', { exact: true }).inputValue(), '')
      assert(!(await dialog.getByRole('checkbox', { name: 'orders_get', exact: false }).isChecked()))
    }
    await capture('connector-inspect', dialog.getByLabel('App', { exact: true }))
    if (fixed) {
      await dialog.getByLabel('App', { exact: true }).selectOption('other')
      if (contextMode && expectedContext) assert.equal(await dialog.getByRole('checkbox', { name: 'orders_get', exact: false }).count(), 0)
      assert.equal(await dialog.getByLabel('Account', { exact: true }).inputValue(), svcIds.instance)
      await dialog.getByLabel('App', { exact: true }).selectOption('orders')
      await dialog.getByRole('checkbox', { name: 'orders_get', exact: false }).waitFor()
      assert(await dialog.getByRole('checkbox', { name: 'orders_get', exact: false }).isChecked())
    }
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(fixture.services.calls.filter((call) => call.method === 'PUT').length, 0)
    assert.deepEqual(saved.capability.toolNames, ['orders_get', 'shipments_track'])

    await page.goto(`${adminUrl}/comms/outreach?tab=templates`, { waitUntil: 'domcontentloaded' })
    await page.getByText('Coffee updates', { exact: true }).click()
    await page.getByRole('heading', { name: 'Coffee updates', exact: true }).waitFor()
    const name = page.getByLabel('Field name', { exact: true })
    await name.fill('Name')
    const addReserved = page.getByRole('button', { name: 'Add name', exact: true })
    if (fixed) {
      await addReserved.click()
      await page.getByRole('alert').getByText('This field name is already in use. Choose another name.',
        { exact: true }).waitFor()
      assert.equal(await name.getAttribute('aria-invalid'), 'true')
    } else assert(await addReserved.isDisabled())
    await capture('template-reserved-name', name)
    await name.fill('Coffee order')
    await page.getByLabel('Filled in from').selectOption('crm')
    const attribute = page.getByLabel('CRM field', { exact: true })
    if (fixed) {
      await attribute.selectOption({ label: 'Favourite drink' })
      assert.equal(await attribute.getByRole('option', { name: 'Native JSON', exact: true }).count(), 0)
    } else await attribute.fill('favorite_drink')
    await capture('template-crm-field', name)
    if (fixed) {
      await page.getByRole('button', { name: 'Add coffee_order', exact: true }).click()
      await name.waitFor()
      await page.getByText('Coffee order', { exact: true }).waitFor()
      assert.deepEqual(fixture.template.mergeFields, [
        { key: 'coffee_order', label: 'Coffee order', source: 'crm:favorite_drink' },
      ])
      await name.fill('Coffee order')
      await page.getByRole('button', { name: 'Add coffee_order', exact: true }).click()
      await page.getByRole('alert').getByText('This field name is already in use. Choose another name.',
        { exact: true }).waitFor()
      fixture.failSchema(true)
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.getByLabel('Filled in from').selectOption('crm')
      await page.getByRole('button', { name: 'Retry', exact: true }).waitFor()
      await capture('template-crm-unavailable', page.getByLabel('Field name', { exact: true }))
      fixture.failSchema(false)
      await page.getByRole('button', { name: 'Retry', exact: true }).click()
      await page.getByLabel('CRM field', { exact: true }).selectOption({ label: 'Favourite drink' })
    }
    assert.deepEqual(errors, [])
    console.log(`PASS CRM setup ${width}: saved connector scope and native template field selection/validation/recovery`)
  } finally { await context.close() }
}
await mkdir(shots, { recursive: true })
const admin = await startAdmin()
const browser = withShellBoot(await chromium.launch(
  { headless: true, executablePath: process.env.CHROMIUM_PATH || undefined }))
try {
  await warmAdmin(browser, '/comms/accounts')
  for (const width of [1280, 390]) await walk(browser, width)
} finally { await browser.close(); await admin.stop() }
