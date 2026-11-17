import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'
import { createProfileFixture } from './profile-fixture.mjs'
import { createCommsPage } from '../comms/page.mjs'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
const fixed = process.env.CRM_CREATE_EXPECT_FIXED !== '0'
const onlyStorage = process.env.CRM_CREATE_STORAGE_ONLY === '1'
const onlyFailure = process.env.CRM_CREATE_PENDING_ONLY === '1' || process.env.CRM_CREATE_INITIAL_ONLY === '1'
const shots = process.env.CRM_CREATE_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'crm-create-recovery')
const walk = async (browser, width, blocked = false) => {
  const fixture = createProfileFixture('deepcrm')
  fixture.mapping.objects = {}
  const calls = []
  let createdId
  const wrapped = { ...fixture, respond: async (route, request) => {
    const path = new URL(request.url()).pathname
    if (request.method() === 'POST' && path.endsWith('/records')) {
      calls.push(request.postDataJSON())
      if (calls.length === 1) return fixture.respond({ fulfill: async answer => {
        createdId = JSON.parse(answer.body).data.recordId
        await route.abort('failed')
      } }, request)
      assert.deepEqual(calls.at(-1), calls[0], 'Retry changed the submitted body or identity')
      if (calls.length === 2) return route.abort('failed')
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: { state: 'done', recordId: createdId } }) })
    }
    if (path.endsWith('/watch') || path.endsWith('/watch/targets')) return route.fulfill({ contentType: 'application/json',
      body: JSON.stringify({ data: path.endsWith('/targets') ? { agentIds: [] } : { watch: null } }) })
    return fixture.respond(route, request)
  } }
  const { page, context } = await createCommsPage(browser, wrapped, width, 900)
  if (blocked) await context.addInitScript(() => {
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key.includes('client-record')) throw new DOMException('Full', 'QuotaExceededError')
      return original.call(this, key, value)
    }
  })
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  try {
    await page.goto(`${adminUrl}/comms/businesses`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Add business', exact: true }).first().click()
    let dialog = page.getByRole('dialog', { name: 'Add business', exact: true })
    const input = () => dialog.getByRole('textbox', { name: /^Name/ })
    await input().fill('Retry cafe (Falkirk)')
    const schemaRefresh = blocked ? null : page.waitForResponse(response => response.url().includes('/schema')
      && response.request().method() === 'GET')
    await dialog.getByRole('button', { name: 'Create business', exact: true }).click()
    if (blocked) {
      await dialog.getByRole('alert').getByText(
        'Your details could not be saved. Keep this window open and try again.', { exact: true }).waitFor()
      assert(!(await dialog.innerText()).includes('Your draft is kept'))
      assert(!(await dialog.innerText()).includes('QuotaExceededError'))
      assert.equal(calls.length, 0, 'Create dispatched without durable recovery')
      assert(await input().isEnabled())
      assert.equal(await input().inputValue(), 'Retry cafe (Falkirk)')
    } else {
      await schemaRefresh
      if (fixed) {
        await dialog.getByRole('button', { name: 'Retry', exact: true }).waitFor()
        assert(await input().isDisabled())
        assert.equal(await input().inputValue(), 'Retry cafe (Falkirk)')
        assert.match(calls[0].idempotencyKey, /^[a-f0-9-]{36}$/)
        assert.notEqual(fixture.schema(fixture.objects.business).authorityVersion, calls[0].authorityVersion)
        await dialog.getByRole('button', { name: 'Retry', exact: true }).click()
        await dialog.getByRole('alert').waitFor()
        assert.equal(calls.length, 2)
        await page.reload({ waitUntil: 'domcontentloaded' })
        await page.getByRole('button', { name: 'Add business', exact: true }).first().click()
        dialog = page.getByRole('dialog', { name: 'Add business', exact: true })
        await dialog.getByRole('button', { name: 'Retry', exact: true }).waitFor()
        assert(await input().isDisabled())
        assert.equal(await input().inputValue(), 'Retry cafe (Falkirk)')
      } else {
        await input().waitFor()
        assert.equal(await input().inputValue(), '', 'Base should expose lost draft after cache revision bump')
      }
    }
    await input().evaluate(element => element.scrollIntoView({ block: 'start' }))
    await page.evaluate(() => document.fonts.ready)
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({ path: join(shots, `${fixed ? 'after' : 'before'}-create-${blocked ? 'storage-blocked' : 'lost-response'}-${width}.png`), fullPage: true })
    if (fixed && !blocked) {
      await dialog.getByRole('button', { name: 'Retry', exact: true }).click()
      await page.getByRole('heading', { name: 'Retry cafe (Falkirk)', exact: true }).waitFor()
      assert.equal(calls.length, 3)
      assert.equal(fixture.writes.length, 1)
      assert(page.url().endsWith(`/${createdId}`))
      assert.equal(fixture.records.get(fixture.objects.business).size, 2)
    }
    assert.deepEqual(errors, [])
    console.log(`PASS create ${width} ${blocked ? 'blocked storage prevents dispatch' : 'lost response and cache revision preserve original attempt'}`)
  } finally { await context.close() }
}
const refused = async browser => {
  const fixture = createProfileFixture('deepcrm')
  const requests = []
  const { page, context } = await createCommsPage(browser, { ...fixture, respond: async (route, request) => {
    const path = new URL(request.url()).pathname
    if (request.method() === 'POST' && path.endsWith('/records')) {
      requests.push(request.postDataJSON())
      if (requests.length === 1) return route.fulfill({ status: 409, contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'CRM_INVALID_VALUE', message: 'Invalid value',
          details: { createAttemptState: 'not_applied' } } }) })
    }
    return fixture.respond(route, request)
  } }, 1280, 900)
  try {
    await page.goto(`${adminUrl}/comms/businesses`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Add business', exact: true }).first().click()
    const dialog = page.getByRole('dialog', { name: 'Add business', exact: true })
    const name = dialog.getByRole('textbox', { name: /^Name/ })
    await name.fill('Refused cafe')
    await dialog.getByRole('button', { name: 'Create business', exact: true }).click()
    await dialog.getByRole('alert').waitFor()
    await name.fill('Corrected cafe')
    assert(await name.isEnabled())
    assert.equal(fixture.writes.length, 0)
    await dialog.getByRole('button', { name: 'Create business', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(requests.length, 2)
    assert.notEqual(requests[0].idempotencyKey, requests[1].idempotencyKey)
    assert.equal(requests[1].values.name, 'Corrected cafe')
    assert.equal(fixture.writes.length, 1)
    console.log('PASS create terminal not-applied proof permits correcting a refused request')
  } finally { await context.close() }
}
const confirmation = async (browser, lost = false) => {
  const fixture = createProfileFixture('deepcrm')
  let continued = 0
  let original
  let createdId
  const { page, context } = await createCommsPage(browser, { ...fixture, respond: async (route, request) => {
    const path = new URL(request.url()).pathname
    if (request.method() === 'POST' && path.endsWith('/records')) {
      if (createdId) {
        assert.deepEqual(request.postDataJSON(), original.postDataJSON())
        return route.fulfill({ contentType: 'application/json',
          body: JSON.stringify({ data: { state: 'done', recordId: createdId } }) })
      }
      if (lost === 'pending' && continued === 1) return route.fulfill({ contentType: 'application/json',
        body: JSON.stringify({ data: { state: 'approval_required' } }) })
      if (lost === 'initial' && !original) { original = request; return route.abort('failed') }
      if (lost === 'initial') assert.deepEqual(request.postDataJSON(), original.postDataJSON())
      original = request
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data:
        { state: 'confirmation', continuation: 'reviewed-create', message: 'Create this business?' } }) })
    }
    if (request.method() === 'POST' && path.endsWith('/continue')) {
      continued++
      assert.deepEqual(request.postDataJSON(), { continuation: 'reviewed-create', confirmed: true })
      if (lost === 'pending' && continued === 1) return route.abort('failed')
      if (lost === 'pending' || lost === 'initial') return fixture.respond(route, original)
      if (lost) return fixture.respond({ fulfill: async answer => {
        createdId = JSON.parse(answer.body).data.recordId
        await route.abort('failed')
      } }, original)
      return route.fulfill({ contentType: 'application/json',
        body: JSON.stringify({ data: { state: 'done', recordId: 'second-business' } }) })
    }
    if (path.endsWith('/watch') || path.endsWith('/watch/targets')) return route.fulfill({
      contentType: 'application/json', body: JSON.stringify({ data: path.endsWith('/targets')
        ? { agentIds: [] } : { watch: null } }),
    })
    return fixture.respond(route, request)
  } }, 390, 900)
  try {
    await page.goto(`${adminUrl}/comms/businesses`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Add business', exact: true }).first().click()
    let dialog = page.getByRole('dialog', { name: 'Add business', exact: true })
    await dialog.getByRole('textbox', { name: /^Name/ }).fill('Confirmed cafe')
    await dialog.getByRole('button', { name: 'Create business', exact: true }).click()
    if (lost === 'initial') {
      await dialog.getByRole('button', { name: 'Retry', exact: true }).click()
      assert.equal(continued, 0)
    }
    await dialog.getByRole('button', { name: 'Confirm', exact: true }).waitFor()
    assert.equal(continued, 0)
    await dialog.getByRole('status').getByRole('button', { name: 'Cancel', exact: true }).click()
    await dialog.getByRole('button', { name: 'Retry', exact: true }).waitFor()
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Add business', exact: true }).first().click()
    dialog = page.getByRole('dialog', { name: 'Add business', exact: true })
    await dialog.getByRole('button', { name: 'Confirm', exact: true }).waitFor()
    assert.equal(continued, 0)
    assert(await dialog.getByRole('textbox', { name: /^Name/ }).isDisabled())
    await dialog.getByRole('button', { name: 'Confirm', exact: true }).click()
    if (lost === true || lost === 'pending') {
      await dialog.getByRole('button', { name: 'Retry', exact: true }).waitFor()
      assert.equal(await dialog.getByRole('button', { name: 'Confirm', exact: true }).count(), 0)
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.getByRole('button', { name: 'Add business', exact: true }).first().click()
      dialog = page.getByRole('dialog', { name: 'Add business', exact: true })
      await dialog.getByRole('button', { name: 'Retry', exact: true }).click()
      if (lost === 'pending') {
        await dialog.getByRole('button', { name: 'Confirm', exact: true }).waitFor()
        assert.equal(continued, 1)
        await dialog.getByRole('button', { name: 'Confirm', exact: true }).click()
      }
      await page.getByRole('heading', { name: 'Confirmed cafe', exact: true }).waitFor()
      assert.equal(fixture.writes.length, 1)
      assert(page.url().endsWith('/' + (createdId || 'created-1')))
    }
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(continued, lost === 'pending' ? 2 : 1)
    const outcome = lost === 'initial'
      ? 'PASS lost initial confirmation returns same retained challenge before explicit Confirm'
      : lost === 'pending'
        ? 'PASS unresolved confirmation reconciles pending state before explicit Confirm'
        : lost ? 'PASS accepted confirmation response loss reconciles original create; no second Confirm'
          : 'PASS create confirmation retained after dismiss/reload; only explicit Confirm continues'
    console.log(outcome)
  } finally { await context.close() }
}
await mkdir(shots, { recursive: true })
const admin = await startAdmin()
const browser = withShellBoot(await chromium.launch(
  { headless: true, executablePath: process.env.CHROMIUM_PATH || undefined }))
try {
  await warmAdmin(browser, '/comms/businesses')
  for (const width of onlyFailure ? [] : [1280, 390]) {
    if (!onlyStorage) await walk(browser, width)
    if (fixed) await walk(browser, width, true)
  }
  if (fixed && !onlyStorage) {
    if (process.env.CRM_CREATE_PENDING_ONLY !== '1' && process.env.CRM_CREATE_INITIAL_ONLY !== '1') {
      await refused(browser); await confirmation(browser); await confirmation(browser, true)
    }
    if (process.env.CRM_CREATE_INITIAL_ONLY !== '1') await confirmation(browser, 'pending')
    await confirmation(browser, 'initial')
  }
} finally { await browser.close(); await admin.stop() }
