import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'
import { createProfileFixture } from './profile-fixture.mjs'
import { createCommsPage } from '../comms/page.mjs'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
const fixed = process.env.CRM_CONTACT_EXPECT_FIXED !== '0'
const shots = process.env.CRM_CONTACT_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'crm-contact-recovery')
const json = (route, data) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data }) })
const walk = async (browser, width) => {
  const fixture = createProfileFixture('deepcrm')
  const calls = []
  let createdId
  const { page, context } = await createCommsPage(browser, { ...fixture, respond: async (route, request) => {
    const path = new URL(request.url()).pathname
    if (request.method() === 'POST' && path.endsWith('/records')) {
      calls.push(request.postDataJSON())
      if (calls.length === 1) return fixture.respond({ fulfill: async answer => {
        createdId = JSON.parse(answer.body).data.recordId
        await route.abort('failed')
      } }, request)
      assert.deepEqual(calls[1], calls[0])
      return json(route, { state: 'done', recordId: createdId })
    }
    if (path.endsWith('/watch')) return json(route, { watch: null })
    if (path.endsWith('/watch/targets')) return json(route, { agentIds: [] })
    if (path.includes('/journal/')) return json(route, { items: [], nextCursor: null })
    if (path === '/api/comms/tasks') return json(route, { items: [],
      meta: { page: 1, pageCount: 1, total: 0, pageSize: 3 } })
    return fixture.respond(route, request)
  } }, width, 900)
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  try {
    await page.goto(`${adminUrl}/comms/customers?view=people`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Add contacts', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Add contacts', exact: true })
    const first = dialog.getByLabel('First name', { exact: true })
    const last = dialog.getByLabel('Last name', { exact: true })
    await first.fill('Robin')
    await last.fill('Recovery')
    const schemaRefresh = page.waitForResponse(response => response.url().includes('/schema')
      && response.request().method() === 'GET')
    await dialog.getByRole('button', { name: 'Add contact', exact: true }).click()
    await schemaRefresh
    if (fixed) {
      await dialog.getByRole('button', { name: 'Retry', exact: true }).waitFor()
      assert(await first.isDisabled())
      assert.equal(await first.inputValue(), 'Robin')
      assert.equal(await last.inputValue(), 'Recovery')
      assert.equal(await dialog.getByRole('button', { name: 'Add contact', exact: true }).count(), 0)
      await dialog.getByLabel('Add to list', { exact: true }).selectOption('__new__')
      assert(await dialog.getByRole('button', { name: 'Retry', exact: true }).isEnabled(),
        'An unrelated incomplete list choice must not block native create recovery')
      await dialog.getByLabel('Add to list', { exact: true }).selectOption('')
    } else {
      await dialog.getByRole('button', { name: 'Add contact', exact: true }).waitFor()
      assert.equal(await first.inputValue(), '')
    }
    await page.evaluate(() => document.fonts.ready)
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({ path: join(shots, `${fixed ? 'after' : 'before'}-contact-retry-${width}.png`), fullPage: true })
    if (fixed) {
      await dialog.getByRole('button', { name: 'Retry', exact: true }).click()
      await page.getByRole('heading', { name: 'Robin Recovery', exact: true }).waitFor()
      assert(page.url().endsWith('/' + createdId))
      assert.equal(fixture.writes.length, 1)
      assert.equal(calls.length, 2)
    }
    assert.deepEqual(errors, [])
    console.log(`PASS contact recovery ${width}: typed name, visible Retry, original request and same person`)
  } finally { await context.close() }
}
await mkdir(shots, { recursive: true })
const admin = await startAdmin()
const browser = withShellBoot(await chromium.launch(
  { headless: true, executablePath: process.env.CHROMIUM_PATH || undefined }))
try {
  await warmAdmin(browser, '/comms/customers?view=people')
  for (const width of [1280, 390]) await walk(browser, width)
} finally { await browser.close(); await admin.stop() }
