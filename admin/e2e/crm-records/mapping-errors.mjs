import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { createProfileFixture } from './profile-fixture.mjs'
import { createCommsPage } from '../comms/page.mjs'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
const fixed = process.env.CRM_MAPPING_EXPECT_FIXED !== '0'
const shots = process.env.CRM_MAPPING_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'crm-mapping-errors')
const codes = ['CRM_MODEL_UNCONFIGURED', 'CRM_MAPPING_INVALID', 'CRM_MODEL_CONFLICT']
const copy = ['not set up for this type of record yet', 'do not match its live schema', 'conflicts with its existing record types or fields']
// Someone who cannot configure the team's CRM is told who finishes it, never sent to the assistant.
const memberCopy = ['Ask a team owner or admin to open Clients', 'A team owner or admin needs to review the setup',
  'A team owner or admin needs to review the setup']
const walk = async (browser, width, code, index, canConfigure) => {
  const fixture = createProfileFixture('deepcrm')
  fixture.mapping.objects = {}
  fixture.setCanConfigure(canConfigure)
  const role = canConfigure ? 'admin' : 'member'
  let failure = true
  const { page, context } = await createCommsPage(browser, { ...fixture, respond: (route, request) => {
    const url = new URL(request.url())
    if (url.pathname === '/api/v1/comms/crm-records/objects') return route.fulfill({ contentType: 'application/json',
      body: JSON.stringify({ data: { records: [], nextCursor: null, scopes: [{ teamId: fixture.ids.team,
        status: failure ? code : 'ready', nextCursor: null }] } }) })
    return fixture.respond(route, request)
  } }, width, 900)
  const errors = []
  page.on('pageerror', e => errors.push(String(e)))
  try {
    await page.goto(`${adminUrl}/comms/locations`, { waitUntil: 'domcontentloaded' })
    const notice = page.getByText(fixed ? (canConfigure ? copy[index] : memberCopy[index]) : /profile setup/,
      { exact: false })
    await notice.waitFor()
    if (fixed) {
      const body = await page.locator('body').innerText()
      assert(!body.includes('profile setup'))
      assert(body.includes(copy[index]), `${role} lost the explanation of what is wrong`)
      assert.equal(body.includes('Ask the assistant'), canConfigure, `${role} got the wrong recovery path`)
      assert.equal(await page.getByText('No locations yet', { exact: false }).count(), 0)
    }
    await page.evaluate(() => document.fonts.ready)
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({ path: join(shots, `${fixed ? 'after' : 'before'}-${code}-${role}-${width}.png`),
      fullPage: true })
    failure = false
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByText('No locations yet', { exact: false }).waitFor()
    assert.equal(await notice.count(), 0)
    assert.deepEqual(errors, [])
    assert.equal(fixture.writes.length, 0)
    console.log(`PASS ${code} ${role} ${width}: truthful failure and healthy empty recovery`)
  } finally { await context.close() }
}
await mkdir(shots, { recursive: true })
const admin = await startAdmin()
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
try {
  await warmAdmin(browser, '/comms/locations')
  for (const width of [1280, 390]) for (const canConfigure of [true, false])
    for (const [index, code] of codes.entries()) await walk(browser, width, code, index, canConfigure)
} finally { await browser.close(); await admin.stop() }
