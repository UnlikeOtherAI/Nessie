import assert from 'node:assert/strict'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright-core'
import { resolveDevPorts } from '../../../scripts/dev-ports.mjs'

// Real API/session/DB/browser; the isolated fixture injects synthetic UOA and Twilio transports.
const ports = resolveDevPorts(), origin = 'http://localhost:' + ports.admin
const metadata = JSON.parse(await readFile(process.env.SMS_API_FIXTURE, 'utf8'))
assert.equal(metadata.port, ports.api)
const artifacts = process.env.SMS_SHOTS_DIR
await mkdir(artifacts, { recursive: true })
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-GB' })
await context.addInitScript((token) => localStorage.setItem('nessie.admin.token', token), metadata.ownerToken)
const page = await context.newPage(), errors = [], externalRequests = []
page.setDefaultTimeout(45000)
page.setDefaultNavigationTimeout(180000)
page.on('pageerror', (error) => errors.push(String(error)))
context.on('request', (request) => {
  if (!['localhost', '127.0.0.1'].includes(new URL(request.url()).hostname)) externalRequests.push(request.url())
})
const headers = { authorization: 'Bearer ' + metadata.ownerToken }
const evidence = async () => (await fetch(origin + '/api/__sms_fixture/evidence', { headers })).json()
let completed = false
try {
  await page.goto(origin + '/admin/phone-numbers/new?country=GB&application=' + metadata.applicationId
    + '&step=chooseNumber')
  const dialog = page.getByRole('dialog', { name: 'Add number', exact: true })
  await dialog.getByRole('checkbox', { name: '+447700900124', exact: true }).waitFor({ state: 'attached' })
  await dialog.getByRole('button', { name: 'Add a business address', exact: true }).click()
  const address = dialog.getByRole('group', { name: 'Add a business address', exact: true })
  for (const [label, value] of [['Business name', 'Fixture company'], ['Street address', '1 Synthetic Road'],
    ['City', 'London'], ['Region / state', 'London'], ['Postcode', 'SW1A 1AA']]) {
    await address.getByLabel(new RegExp('^' + label)).fill(value)
  }
  await address.getByLabel(/^Country/).selectOption('GB')
  await address.getByRole('button', { name: 'Save address', exact: true }).click()
  await address.waitFor({ state: 'hidden' })
  // The priced button on the naming step is the acceptance of the price; there is no separate consent checkbox.
  await dialog.getByRole('button', { name: 'Next', exact: true }).click()
  await dialog.getByLabel('+447700900124', { exact: true }).fill('Paid browser support')
  assert.equal(await dialog.getByRole('checkbox').count(), 0)
  await dialog.getByRole('button', { name: /^Add 1 number · / }).click()
  await dialog.getByRole('heading', { name: 'Pay for this number', exact: true }).waitFor()
  const operationId = new URL(page.url()).searchParams.get('operation')
  assert.ok(operationId)
  assert.deepEqual(await evidence(), { purchases: 0, payments: 1 })
  await page.reload()
  await dialog.getByRole('button', { name: 'Open secure payment', exact: true }).waitFor()
  await page.screenshot({ path: join(artifacts, 'actual-payment-before-purchase.png'), fullPage: true })
  assert.deepEqual(await evidence(), { purchases: 0, payments: 1 })
  // Registered before payment completes: with one team the assignment follows the purchase at once.
  const saved = page.waitForResponse((response) => /\/api\/sms\/numbers\/[^/]+\/settings$/.test(response.url())
    && response.request().method() === 'POST', { timeout: 120000 })
  assert.equal((await fetch(origin + '/api/__sms_fixture/paid', { method: 'POST', headers })).status, 200)
  // The open payment screen notices the confirmed payment and adds the number without another press.
  await page.getByRole('heading', { name: 'Paid browser support', exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: /already paid/i }).count(), 0)
  assert.deepEqual(await evidence(), { purchases: 1, payments: 1 })
  const numberId = new URL(page.url()).pathname.split('/').at(-1)
  // One team is assigned automatically; several ask which team will use the number first.
  const question = page.getByRole('heading', { name: 'Which team will use this number?', exact: true })
  if (await question.isVisible()) {
    await page.getByLabel('Assigned team', { exact: true }).selectOption(metadata.teamId)
    await page.getByRole('button', { name: 'Use this team', exact: true }).click()
  }
  assert.equal((await saved).status(), 200)
  await page.getByText('Setting up messaging…', { exact: true }).waitFor({ state: 'detached' })
  await page.reload()
  assert.equal(await page.getByLabel('Assigned team', { exact: true }).inputValue(), metadata.teamId)
  await page.screenshot({ path: join(artifacts, 'actual-paid-team-assignment.png'), fullPage: true })
  const team = await fetch(origin + '/api/sms/teams/' + metadata.teamId, { headers })
  assert.equal(team.status, 200)
  assert.equal((await team.json()).data.numbers.find((row) => row.id === numberId).teamId, metadata.teamId)
  assert.deepEqual(await evidence(), { purchases: 1, payments: 1 })
  assert.deepEqual(errors, [])
  assert.deepEqual(externalRequests, [])
  completed = true
} finally {
  await page.screenshot({ path: join(artifacts, completed ? 'actual-paid-complete.png' : 'actual-paid-failure.png'),
    fullPage: true })
  await writeFile(join(artifacts, 'results.json'), JSON.stringify({ revision:
    execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  outcome: completed ? 'PASS' : 'FAIL', evidence: await evidence(), errors, externalRequests }, null, 2))
  await browser.close()
}
