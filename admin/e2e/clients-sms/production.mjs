import { selectNumberCountry } from './select-country.mjs'
import assert from 'node:assert/strict'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { resolveDevPorts } from '../../../scripts/dev-ports.mjs'
import { verifyActualLegalApplication, verifyActualAgentAssignment } from './production-legal.mjs'

// Start api/test/sms-api-fixture.ts --serve and the ordinary Vite admin first.
// The actual server owns auth, authorization, persistence and provider adapter calls.
// Only the fixture's Twilio transport is simulated. Browser responses are never replaced.
const ports = resolveDevPorts()
const origin = 'http://localhost:' + ports.admin
const metadata = JSON.parse(await readFile(process.env.SMS_API_FIXTURE
  ?? join(homedir(), '.nessie/testing/sms-production-sol/api-fixture.json'), 'utf8'))
assert.equal(metadata.port, ports.api, 'The actual API fixture must use this worktree’s fixed API port')
const artifacts = process.env.SMS_SHOTS_DIR ?? join(homedir(), '.nessie/testing/clients-sms-production')
await mkdir(artifacts, { recursive: true })
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
const results = [], errors = [], providerRequests = []
let completed = false
const read = async (path, token) => {
  const response = await fetch(origin + path, { headers: { authorization: 'Bearer ' + token } })
  assert.equal(response.status, 200, 'Authenticated fixture read: ' + path)
  return (await response.json()).data
}
const openContext = async (token, width) => {
  const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, locale: 'en-GB' })
  await context.addInitScript((value) => localStorage.setItem('nessie.admin.token', value), token)
  context.on('request', (request) => {
    if (new URL(request.url()).hostname.endsWith('twilio.com')) providerRequests.push(request.method())
  })
  const page = await context.newPage()
  page.setDefaultTimeout(30000)
  page.setDefaultNavigationTimeout(180000)
  page.on('pageerror', (error) => errors.push(String(error)))
  return { context, page }
}
const shot = async (page, name) => {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No horizontal overflow')
  await page.screenshot({ path: join(artifacts, name + '.png'), fullPage: true, animations: 'disabled' })
}
try {
  const status = await read('/api/v1/comms/sms-administration/status', metadata.ownerToken)
  assert.equal(status.configured, true)
  assert.equal(status.quotation, 'unavailable', 'No production quote authority is fabricated')
  const directory = await read('/api/v1/comms/sms-administration/directory', metadata.ownerToken)
  const number = directory.numbers[0]
  assert.ok(number)
  for (const width of [390, 1280]) {
    const { context, page } = await openContext(metadata.ownerToken, width)
    try {
      await page.goto(origin + '/admin/phone-numbers')
      await page.getByRole('heading', { name: 'Phone numbers', exact: true }).waitFor()
      assert.equal(await page.getByText('Sample data', { exact: true }).count(), 0, 'Ordinary production rendering')
      await page.getByRole('button', { name: 'Add number', exact: true }).click()
      await selectNumberCountry(page, 'GB')
      // One business with an approved application: nothing to choose, so the number step opens.
      await page.getByRole('dialog').getByRole('button', { name: 'Next', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: 'Add number', exact: true })
      await dialog.getByText('Applying as Fixture company', { exact: true }).waitFor()
      await page.getByText('Prices aren’t available on this Nessie server', { exact: false }).waitFor()
      // Without the quotation authority there is no priced button, no estimate and no bypass.
      assert.equal(await dialog.getByRole('button', { name: /^Add \d+ numbers? ·/ }).count(), 0)
      assert.equal(await dialog.getByRole('button', { name: 'Refresh prices', exact: true }).count(), 0)
      assert.equal(await dialog.getByText(/€\s?[0-9]|EUR [0-9]/).count(), 0)
      await shot(page, 'production-quotes-unavailable-' + width)
      // An assigned number that was never set up sets up its messaging by itself once.
      const current = (await read('/api/v1/comms/sms-administration/directory', metadata.ownerToken)).numbers.find((row) => row.id === number.id)
      const routed = current.teamId && !current.routingReady ? page.waitForResponse((response) =>
        response.url().endsWith('/numbers/' + number.id + '/routing')) : null
      await page.goto(origin + '/admin/phone-numbers/' + number.id)
      if (routed) assert.equal((await routed).status(), 200, 'Automatic messaging setup succeeds against the fixture')
      await page.getByText('Setting up messaging…', { exact: true }).waitFor({ state: 'detached' })
      await page.getByRole('button', { name: 'Edit number', exact: true }).click()
      const edit = page.getByRole('dialog', { name: 'Edit number', exact: true })
      const savedNumber = page.waitForResponse((response) => response.url().endsWith('/numbers/' + number.id + '/settings')
        && response.request().method() === 'POST')
      // The name saves as the person leaves the field.
      await edit.getByLabel(/^Number name/).fill('Production fixture ' + width)
      await edit.getByLabel(/^Number name/).press('Tab')
      const savedResponse = await savedNumber
      await edit.getByRole('button', { name: 'Close', exact: true }).click()
      assert.equal(savedResponse.status(), 200, (await savedResponse.json()).error?.code ?? 'Number settings rejected')
      await page.getByRole('heading', { name: 'Production fixture ' + width, exact: true }).waitFor()
      await page.reload()
      await page.getByRole('button', { name: 'Edit number', exact: true }).click()
      assert.equal(await page.getByRole('dialog', { name: 'Edit number', exact: true }).getByLabel(/^Number name/)
        .inputValue(), 'Production fixture ' + width)
      await page.getByRole('dialog', { name: 'Edit number', exact: true }).getByRole('button', { name: 'Close', exact: true })
        .click()
      assert.equal(await page.getByText('Responsible agent', { exact: true }).count(), 0)
      await shot(page, 'production-number-' + width)
      results.push(width + ': real owner routes, mobile wizard, missing quote blocks purchase, saved number survives reload')
      const applicationId = await verifyActualLegalApplication({ page, origin, width, shot })
      const savedDirectory = await read('/api/v1/comms/sms-administration/directory', metadata.ownerToken)
      const application = savedDirectory.applications.find((row) => row.id === applicationId)
      assert.equal(application.status, 'pending')
      assert.equal(application.contactEmail, 'applications@example.test')
      assert.equal(application.operation, null)
      const business = savedDirectory.businesses.find((row) => row.id === application.businessId)
      assert.equal(business.documents.find((row) => application.documentIds.includes(row.id)).hasFile, true)
      results.push(width + ': real application, address, synthetic file, persisted contact and provider submission')
      if (width === 1280) {
        await verifyActualAgentAssignment({ page, origin, metadata, shot })
        const team = await read('/api/v1/comms/sms-administration/teams/' + metadata.teamId, metadata.ownerToken)
        assert.equal(team.numbers.find((row) => row.id === metadata.numberId).agentId, null)
        results.push('Without UOA’s SMS authority a responsible agent is refused, said so, and nothing is half-saved')
      }
    } catch (error) {
      await page.screenshot({ path: join(artifacts, 'failure-' + width + '.png'), fullPage: true })
      throw error
    } finally { await context.close() }
  }
  const { context, page } = await openContext(metadata.memberToken, 390)
  try {
    await page.goto(origin + '/admin/phone-numbers')
    await page.getByText('Organisation administration access is required.', { exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Add number', exact: true }).count(), 0)
    await page.goto(origin + '/admin/teams/' + metadata.teamId + '?tab=phoneNumbers')
    await page.getByText('Production fixture 1280', { exact: true }).click()
    await page.getByRole('heading', { name: 'Where should incoming texts go?', exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Where should incoming texts go?', exact: true }).count(), 0)
    await shot(page, 'production-member-team-read-only')
    results.push('Real member session cannot read organisation inventory; selected-team number remains reachable and read-only')
  } finally { await context.close() }
  assert.deepEqual(errors, [])
  assert.deepEqual(providerRequests, [])
  completed = true
} finally {
  await writeFile(join(artifacts, 'results.json'), JSON.stringify({ revision,
    outcome: completed ? 'PASS' : 'FAIL', results, errors, providerRequests }, null, 2))
  await browser.close()
}
