import assert from 'node:assert/strict'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'
import { resolveDevPorts } from '../../../scripts/dev-ports.mjs'

// Start api/test/sms-api-fixture.ts --serve with SMS_API_FIXTURE_UNCONFIGURED=1 and the ordinary Vite
// admin first. The actual server answers as one without the Twilio settings; nothing is intercepted.
const ports = resolveDevPorts()
const origin = 'http://localhost:' + ports.admin
const metadata = JSON.parse(await readFile(process.env.SMS_API_FIXTURE
  ?? join(homedir(), '.nessie/testing/sms-production-sol/api-fixture.json'), 'utf8'))
assert.equal(metadata.port, ports.api, 'The actual API fixture must use this worktree’s fixed API port')
const artifacts = process.env.SMS_SHOTS_DIR ?? join(homedir(), '.nessie/testing/clients-sms-production')
await mkdir(artifacts, { recursive: true })
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const SETTINGS = ['TWILIO_ACCOUNT_SID', 'TWILIO_API_KEY_SID', 'TWILIO_API_KEY_SECRET', 'TWILIO_AUTH_TOKEN',
  'NESSIE_SMS_PUBLIC_ORIGIN']
const browser = withShellBoot(await chromium.launch(
  { headless: true, executablePath: process.env.CHROMIUM_PATH || undefined }))
const results = [], errors = [], smsRequests = []
let completed = false
const openContext = async (token, width) => {
  const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, locale: 'en-GB' })
  await context.addInitScript((value) => localStorage.setItem('nessie.admin.token', value), token)
  context.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/sms/')) smsRequests.push(path)
  })
  const page = await context.newPage()
  page.setDefaultTimeout(30000)
  page.setDefaultNavigationTimeout(180000)
  page.on('pageerror', (error) => errors.push(String(error)))
  return { context, page }
}
const shown = (locator) => locator.filter({ visible: true })
const shot = async (page, name) => {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No horizontal overflow')
  await page.screenshot({ path: join(artifacts, name + '.png'), fullPage: true, animations: 'disabled' })
}
try {
  const status = await fetch(origin + '/api/sms/status', { headers: { authorization: 'Bearer ' + metadata.ownerToken } })
  assert.equal(status.status, 200)
  assert.equal((await status.json()).data.configured, false, 'The fixture must run without the SMS provider')
  for (const width of [1280, 390]) {
    const { context, page } = await openContext(metadata.ownerToken, width)
    try {
      smsRequests.length = 0
      await page.goto(origin + '/admin')
      await shown(page.getByRole('link', { name: 'Phone numbers', exact: true })).first().click()
      await page.waitForURL((url) => url.pathname === '/admin/phone-numbers')
      const state = shown(page.getByTestId('sms-not-configured')).last()
      await state.getByText('SMS isn’t switched on for this organisation yet.', { exact: false }).waitFor()
      for (const name of SETTINGS) assert.equal(await state.getByText(name, { exact: true }).count(), 0)
      assert.equal(await shown(page.getByText('Loading…', { exact: true })).count(), 0)
      assert.equal(await shown(page.getByRole('button', { name: 'Add number', exact: true })).count(), 0)
      assert.equal(await shown(page.getByRole('tab')).count(), 0)
      await shot(page, 'production-unconfigured-numbers-' + width)
      await page.goto(origin + '/admin/teams/' + metadata.teamId + '?tab=phoneNumbers')
      await shown(page.getByTestId('sms-not-configured')).last()
        .getByText('so no phone number can be allocated to this team', { exact: false }).waitFor()
      await shot(page, 'production-unconfigured-team-' + width)
      // Longer than the directory's refresh interval: the server is asked only whether SMS exists.
      await page.waitForTimeout(11000)
      assert.deepEqual([...new Set(smsRequests)], ['/api/sms/status'])
      results.push(width + ': Admin row opens one settled client explanation without deployment settings; team tab says so; '
        + 'only the status read reached the API')
    } catch (error) {
      await page.screenshot({ path: join(artifacts, 'unconfigured-failure-' + width + '.png'), fullPage: true })
      throw error
    } finally { await context.close() }
  }
  const { context, page } = await openContext(metadata.memberToken, 390)
  try {
    await page.goto(origin + '/admin/teams/' + metadata.teamId + '?tab=phoneNumbers')
    await shown(page.getByTestId('sms-not-configured')).last()
      .getByText('so no phone number can be allocated to this team', { exact: false }).waitFor()
    assert.equal(await page.getByText('TWILIO_ACCOUNT_SID', { exact: true }).count(), 0)
    await page.goto(origin + '/admin')
    await shown(page.getByRole('link', { name: 'Agents', exact: true })).first().waitFor()
    assert.equal(await shown(page.getByRole('link', { name: 'Phone numbers', exact: true })).count(), 0)
    await shot(page, 'production-unconfigured-member')
    results.push('Member: the team tab says SMS is not set up, without server settings; no Admin Phone numbers row')
  } finally { await context.close() }
  assert.deepEqual(errors, [])
  completed = true
} finally {
  await writeFile(join(artifacts, 'unconfigured-results.json'), JSON.stringify({ revision,
    outcome: completed ? 'PASS' : 'FAIL', results, errors }, null, 2))
  await browser.close()
}
