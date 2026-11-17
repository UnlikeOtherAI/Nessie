import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'
import { createProfileFixture } from './profile-fixture.mjs'
import { createCommsPage } from '../comms/page.mjs'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'

const shots = process.env.CRM_HOURS_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'crm-hours-readback')
const company = process.env.CRM_HOURS_COMPANY === '1'
const readable = process.env.CRM_HOURS_EXPECT_READABLE !== '0'
const intervals = (...values) => ({ state: 'intervals', intervals: values.map(([start, end, endDayOffset = 0]) =>
  ({ start, end, endDayOffset })) })
const hours = {
  timeZone: 'Europe/London',
  weekly: { mon: intervals([480, 1020]), tue: { state: 'unknown', intervals: [] },
    wed: { state: 'all_day', intervals: [] }, thu: intervals([540, 780], [840, 1080]),
    fri: intervals([1200, 120, 1]), sat: intervals([540, 1440]), sun: { state: 'closed', intervals: [] } },
  exceptions: [{ date: '2026-12-25', hours: { state: 'closed', intervals: [] } },
    { date: '2026-12-31', hours: intervals([540, 720]) }],
}
const group = (page, name) => page.getByRole('group', { name, exact: true })

const walk = async (browser, width) => {
  const fixture = createProfileFixture('deepcrm')
  const role = company ? 'business' : 'location'
  if (company) { fixture.mapping.objects = {}; fixture.mapping.relations = {}; fixture.mapping.presentations = [] }
  const fields = fixture.fields.get(fixture.objects[role])
  if (company) fields.push({ key: 'opening_hours', label: 'Opening hours', type: 'hours', description: '',
    multiple: false, required: false, readOnly: false, custom: true, archivable: true, hasDefault: false, options: [] })
  const field = fields.find((item) => item.key === 'opening_hours')
  field.readOnly = true
  // A similarly shaped JSON value is deliberately not a semantic hours field.
  fields.push({ ...field, key: 'opaque', label: 'Native metadata', type: 'json', config: undefined })
  fixture.add(role, 'review-cafe', { name: 'Review cafe (Falkirk)', opening_hours: hours,
    opaque: { start: 480, end: 1020, endDayOffset: 0 } })
  const record = fixture.records.get(fixture.objects[role]).get('review-cafe')
  const { page, context } = await createCommsPage(browser, { ...fixture, respond: (route, request) => {
    const path = new URL(request.url()).pathname
    if (path.endsWith('/watch') || path.endsWith('/watch/targets')) return route.fulfill({
      contentType: 'application/json', body: JSON.stringify({ data: path.endsWith('/targets')
        ? { agentIds: [] } : { watch: null } }),
    })
    return fixture.respond(route, request)
  } }, width, 900)
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  try {
    await page.goto(`${adminUrl}/comms/${company ? 'businesses' : 'locations'}`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('link', { name: /Review cafe \(Falkirk\)/ }).click()
    await page.getByRole('heading', { name: 'Review cafe (Falkirk)', exact: true }).waitFor()
    const schedule = group(page, 'Opening hours')
    if (company && !(await schedule.isVisible())) await page.locator('summary').filter({ hasText: 'More fields' }).click()
    await schedule.waitFor()
    const text = await schedule.innerText()
    if (readable) {
      for (const expected of ['Europe/London', 'Monday', '08:00–17:00', 'Tuesday', 'Unknown',
        'Wednesday', 'Open 24 hours', 'Thursday', '09:00–13:00, 14:00–18:00',
        'Friday', '20:00–02:00 (Next day)', 'Saturday', '09:00–00:00 (Next day)',
        'Sunday', 'Closed', '25 Dec 2026', '31 Dec 2026', '09:00–12:00']) assert(text.includes(expected), expected)
      assert(!text.includes('endDayOffset'))
      assert(!text.includes('1020'))
    } else {
      assert(text.includes('endDayOffset'))
      assert(text.includes('1020'))
    }
    assert.equal(await schedule.locator('input, select, button').count(), 0)
    const opaque = await group(page, 'Native metadata').innerText()
    assert(opaque.includes('480') && opaque.includes('endDayOffset'))
    assert(!opaque.includes('08:00'))
    await schedule.evaluate((element) => element.scrollIntoView({ block: 'start' }))
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({ path: join(shots, `${readable ? 'after' : 'before'}-${company ? 'company-' : ''}hours-${width}.png`), fullPage: true })

    record.values.opening_hours = null
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { name: 'Review cafe (Falkirk)', exact: true }).waitFor()
    assert.equal(await group(page, 'Opening hours').count(), 0, 'An empty read-only field should remain omitted')
    record.values.opening_hours = { timeZone: 'Europe/London', weekly: {} }
    await page.reload({ waitUntil: 'domcontentloaded' })
    assert((await group(page, 'Opening hours').innerText()).includes('timeZone'))

    record.values.opening_hours = hours
    field.readOnly = false
    await page.reload({ waitUntil: 'domcontentloaded' })
    await group(page, 'Opening hours').getByLabel(/Time zone/).waitFor()
    assert.equal(await group(page, 'Opening hours').getByLabel('Monday', { exact: true }).inputValue(), 'intervals')
    record.redactedKeys = ['opening_hours']
    await page.reload({ waitUntil: 'domcontentloaded' })
    await group(page, 'Opening hours').getByText('Restricted', { exact: true }).waitFor()
    assert(!(await group(page, 'Opening hours').innerText()).includes('Europe/London'))
    assert.equal(fixture.writes.length, 0)
    assert.deepEqual(errors, [])
    console.log(`PASS CRM hours at ${width} ${company ? 'standard business, empty profile mapping' : 'location'}: read-only schedule, opaque JSON, empty/malformed, editable and redacted`)
  } finally { await context.close() }
}

await mkdir(shots, { recursive: true })
const admin = await startAdmin()
const browser = withShellBoot(await chromium.launch(
  { headless: true, executablePath: process.env.CHROMIUM_PATH || undefined }))
try {
  await warmAdmin(browser, '/comms/locations')
  for (const width of [1280, 390]) await walk(browser, width)
} finally { await browser.close(); await admin.stop() }
