import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright-core'
import { resolveDevPorts } from '../../../scripts/dev-ports.mjs'
import { teamId, otherTeamId } from './seed.mjs'
import { smsConversationId } from './comms.mjs'

const ports = resolveDevPorts()
const origin = 'http://localhost:' + ports.admin
const apiOrigin = 'http://127.0.0.1:' + ports.api
const artifacts = process.env.SMS_SHOTS_DIR ?? join(homedir(), '.nessie/testing/clients-sms-admin')
await mkdir(artifacts, { recursive: true })
const control = async (body) => {
  const response = await fetch(apiOrigin + '/__sms-review/control', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
  assert.equal(response.status, 200)
  return (await response.json()).data
}
await control({ reset: true })
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
const results = []
const errors = []
const providerRequests = []
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
let completed = false
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
context.on('request', (request) => {
  if (new URL(request.url()).hostname.endsWith('twilio.com')) providerRequests.push(request.method())
})
const page = await context.newPage()
page.setDefaultTimeout(20000)
page.setDefaultNavigationTimeout(90000)
page.on('pageerror', (error) => errors.push(String(error)))
const shot = (name) => page.screenshot({ path: join(artifacts, name + '.png'), fullPage: true, animations: 'disabled' })
const open = async (path, heading) => {
  await page.goto(origin + path)
  if (heading) await page.getByRole('heading', { name: heading, exact: true }).waitFor()
}
const pass = (name) => { results.push(name); console.log('PASS ' + name) }
const chooseTab = async (label, name) => {
  const tabs = page.getByRole('tablist', { name: label, exact: true })
  await tabs.or(page.getByRole('button', { name: label, exact: true })).waitFor()
  if (await tabs.isVisible()) await page.getByRole('tab', { name, exact: true }).click()
  else {
    await page.getByRole('button', { name: label, exact: true }).click()
    await page.getByRole('option', { name, exact: true }).click()
  }
}
try {
  await open('/admin/businesses', 'Our businesses')
  await page.getByText('UnlikeOtherAI Ltd', { exact: true }).waitFor()
  await page.getByText('UnlikeOtherAI s.r.o.', { exact: true }).waitFor()
  await shot('01-businesses-desktop')
  pass('J01/J02: both legal entities reachable in real Admin')

  await page.getByText('UnlikeOtherAI Ltd', { exact: true }).click()
  await chooseTab('Business sections', 'Documents')
  await page.getByText('Sample Companies House extract.pdf', { exact: true }).waitFor()
  await shot('02-documents-desktop')
  await page.getByLabel('Choose a document', { exact: true }).setInputFiles({
    name: 'sample-authority.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 sample only'),
  })
  await page.getByRole('button', { name: 'Add sample document', exact: true }).click()
  await page.getByText('sample-authority.pdf', { exact: true }).waitFor()
  pass('J05: sample document metadata accepted and listed')

  await open('/admin/businesses/new', 'Add business')
  for (const [label, value] of [
    ['Legal business name', 'Sample partner Ltd'], ['Business registration number', 'DEMO-UK-003'],
    ['Registered address', '20 Sample Road'], ['City', 'London'], ['Postcode', 'SW1A 1AA'],
    ['Business website', 'https://example.com'], ['Authorised representative', 'Sam Example'],
    ['Representative’s work email', 'sam@example.com'],
  ]) await page.getByLabel(new RegExp('^' + label)).fill(value)
  await page.getByRole('button', { name: 'Save business', exact: true }).click()
  await page.getByRole('heading', { name: 'Sample partner Ltd', exact: true }).waitFor()
  const newBusinessId = new URL(page.url()).pathname.split('/').at(-1)
  await page.reload()
  assert.equal(await page.getByLabel(/^Legal business name/).inputValue(), 'Sample partner Ltd')
  await open('/admin/phone-numbers/new', 'Add number')
  await page.getByLabel('Legal business', { exact: true }).selectOption(newBusinessId)
  await page.getByLabel('Number country', { exact: true }).selectOption('GB')
  await page.getByRole('button', { name: 'Start application', exact: true }).click()
  await page.getByLabel(/^Representative’s mobile number/).waitFor()
  assert.equal(await page.getByLabel(/^Representative’s mobile number/).inputValue(), '')
  await page.getByLabel(/^Registration authority/).fill('Companies House')
  await page.getByLabel(/^Representative’s mobile number/).fill('+447700900900')
  await page.getByLabel(/^Business classification/).selectOption('reseller')
  await page.getByLabel(/^Will numbers be assigned to end customers/).selectOption('yes')
  await page.getByLabel(/^Business classification/).selectOption('direct')
  assert.equal(await page.getByLabel(/^Will numbers be assigned to end customers/).count(), 0)
  assert.equal(await page.getByLabel('Select existing evidence').count(), 0)
  assert.equal(await page.getByRole('button', { name: 'Add sample document', exact: true }).count(), 0)
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.getByRole('button', { name: 'Submit sample application', exact: true }).click()
  await page.getByText('Twilio review is pending.', { exact: false }).waitFor()
  await chooseTab('Number setup steps', '1. Requirements')
  await page.getByText('Direct customer', { exact: true }).waitFor()
  assert.equal(await page.getByText('Will numbers be assigned to end customers?', { exact: true }).count(), 0)
  await shot('02-new-uk-submitted-details')
  await chooseTab('Number setup steps', '3. Review')
  await shot('02-new-uk-application-review')
  pass('J02/J04/J06: new business persists, conditional UK fields submit without an invented identity handoff')

  await open('/admin/phone-numbers/new', 'Add number')
  await page.getByLabel('Legal business', { exact: true }).selectOption('uk')
  await page.getByLabel('Number country', { exact: true }).selectOption('DE')
  await page.getByText('German mobile numbers require', { exact: false }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Start application', exact: true }).isDisabled(), true)
  await shot('03-germany-missing-evidence')
  await page.getByLabel('Number country', { exact: true }).selectOption('FR')
  assert.equal(await page.getByRole('button', { name: 'Start application', exact: true }).isDisabled(), true)
  await page.getByLabel('Number country', { exact: true }).selectOption('US')
  assert.equal(await page.getByRole('button', { name: 'Start application', exact: true }).isDisabled(), true)
  pass('J03/J04: missing evidence, unknown rules and no mobile inventory block creation')

  await page.getByLabel('Number country', { exact: true }).selectOption('GB')
  await page.getByRole('button', { name: 'Choose number', exact: true }).click()
  await chooseTab('Number setup steps', '4. Choose number')
  await page.getByLabel(/^Available mobile number/).selectOption('+44 7700 900789')
  await page.getByLabel(/^Number name/).fill('Partnerships')
  await page.getByLabel('Description', { exact: true }).fill('Partner enquiries')
  await page.getByRole('checkbox').check()
  await shot('04-approved-purchase')
  await page.getByRole('button', { name: 'Add sample number', exact: true }).click()
  await page.getByRole('heading', { name: 'Partnerships', exact: true }).waitFor()
  const purchasedNumberPath = new URL(page.url()).pathname
  await page.getByLabel('Assigned team', { exact: true }).selectOption(teamId)
  await page.getByRole('button', { name: 'Save changes', exact: true }).click()
  await page.reload()
  assert.equal(await page.getByLabel('Assigned team', { exact: true }).inputValue(), teamId)
  assert.equal(await page.getByText('Responsible agent', { exact: true }).count(), 0)
  await shot('04-organisation-team-allocation')
  pass('J07/J08: approved bundle purchase, persisted number details, organisation assigns only team')

  await open('/admin/phone-numbers/applications/identity-demo?step=verification')
  await page.getByRole('button', { name: 'Start identity verification', exact: true }).click()
  await page.getByRole('img', { name: 'Scan to open the sample identity-verification handoff' }).waitFor()
  const link = page.getByRole('link', { name: 'Open on this device', exact: true })
  let target = await link.getAttribute('href')
  assert.ok(target.includes('/api/sms-handoff/'))
  await shot('05-verification-qr-desktop')
  await page.setViewportSize({ width: 390, height: 844 })
  await shot('05-verification-qr-phone')
  await page.setViewportSize({ width: 1280, height: 900 })
  const expiredLink = target
  await control({ applicationId: 'identity-demo', verificationState: 'expired' })
  await page.reload()
  await page.getByRole('button', { name: 'Get a new verification link', exact: true }).waitFor()
  assert.equal(await page.getByRole('link', { name: 'Open on this device', exact: true }).count(), 0)
  assert.equal((await context.request.get(expiredLink)).status(), 410)
  await shot('05-verification-expired')
  await page.getByRole('button', { name: 'Get a new verification link', exact: true }).click()
  await link.waitFor()
  target = await link.getAttribute('href')
  assert.notEqual(target, expiredLink)
  const handoff = await context.newPage()
  await handoff.goto(target)
  await handoff.getByRole('button', { name: 'Complete sample verification', exact: true }).click()
  await handoff.getByText('Sample check complete.', { exact: false }).waitFor()
  await handoff.close()
  await page.getByRole('button', { name: 'Check status', exact: true }).click()
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.getByRole('button', { name: 'Submit sample application', exact: true }).click()
  await page.getByText('Twilio review is pending.', { exact: false }).waitFor()
  pass('J17: QR / same-device handoff, provider return and separate pending application')

  await control({ applicationId: 'identity-demo', status: 'rejected' })
  await page.reload()
  await chooseTab('Number setup steps', '1. Requirements')
  await page.getByText('Sample review: replace the illegible identity document.', { exact: true }).first().waitFor()
  await shot('06-application-action-needed')
  pass('J06: rejected application shows provider issue and correction form')

  await open('/admin/teams/' + teamId + '?tab=phoneNumbers')
  await page.getByText('Sales', { exact: true }).click()
  await page.getByRole('heading', { name: 'Responsible agent', exact: true }).waitFor()
  await shot('07-team-agent-assignment')
  await page.getByLabel('Allow the agent to reply automatically').uncheck()
  await page.getByRole('button', { name: 'Save assignment', exact: true }).click()
  await page.reload()
  assert.equal(await page.getByLabel('Allow the agent to reply automatically').isChecked(), false)
  await open('/admin/teams/' + otherTeamId + '/phone-numbers/uk-sales')
  await page.getByText('Select this team in the team switcher', { exact: false }).waitFor()
  assert.equal(await page.getByText('Alex · client assistant', { exact: true }).count(), 0)
  pass('J09/J15: team-owned agent setting persists and another team detail is refused')

  await open('/admin/phone-numbers/uk-sales?tab=destinations')
  assert.equal(await page.getByLabel('Allow sending to Germany').isDisabled(), true)
  await page.getByLabel('Allow sending to Czechia').click()
  await page.locator('input[aria-label="Allow sending to Czechia"]:not(:checked)').waitFor()
  await page.reload()
  assert.equal(await page.getByLabel('Allow sending to Czechia').isChecked(), false)
  await shot('08-destinations')
  await open('/admin/phone-numbers/uk-sales?tab=messaging', 'Sales')
  await page.getByLabel('Queue validity (seconds)', { exact: true }).fill('900')
  await page.getByRole('button', { name: 'Save service settings', exact: true }).click()
  await page.getByRole('button', { name: 'Save service settings', exact: true }).waitFor({ state: 'visible' })
  await page.reload()
  assert.equal(await page.getByLabel('Queue validity (seconds)', { exact: true }).inputValue(), '900')
  await shot('08-messaging-service')
  pass('J10/J11: local destination restriction persists and provider blocks cannot be overridden')

  await open('/comms/inbox')
  await page.getByText('Delivery time', { exact: true }).first().click()
  await page.waitForURL('**/' + smsConversationId + '*')
  await page.getByRole('textbox', { name: 'Reply', exact: true }).waitFor()
  await page.getByRole('textbox', { name: 'Reply', exact: true }).fill('Hello, your order will arrive tomorrow.')
  await page.getByTestId('sms-segments').filter({ hasText: 'Estimated SMS segments: 1' }).waitFor()
  await shot('09-existing-clients-sms')
  pass('J12: SMS opens in the existing Clients conversation and composer')

  await page.setViewportSize({ width: 390, height: 844 })
  for (const [path, name] of [
    ['/admin/businesses', '10-businesses-phone'], ['/admin/phone-numbers', '11-numbers-phone'],
    ['/admin/phone-numbers/applications/identity-demo?step=requirements', '12-application-phone'],
    ['/admin/teams/' + teamId + '/phone-numbers/uk-sales', '13-agent-phone'],
    ['/admin/phone-numbers/uk-sales?tab=destinations', '13-destinations-phone'],
  ]) {
    await open(path)
    await page.getByRole('heading', { level: 1 }).waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No page-level horizontal overflow')
    await shot(name)
  }
  pass('J16: real routes render without horizontal overflow at 390 px')
  await page.setViewportSize({ width: 1280, height: 900 })
  await open('/admin/phone-numbers', 'Phone numbers')
  await shot('13-numbers-desktop')
  await open(purchasedNumberPath, 'Partnerships')
  await page.getByRole('button', { name: 'Pause sending', exact: true }).click()
  await page.getByRole('button', { name: 'Resume sending', exact: true }).waitFor()
  await page.getByLabel(/^Number name/).fill('Partnerships paused')
  await page.getByRole('button', { name: 'Save changes', exact: true }).click()
  await page.getByRole('heading', { name: 'Partnerships paused', exact: true }).waitFor()
  await page.reload()
  await page.getByRole('button', { name: 'Resume sending', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Release number', exact: true }).click()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.getByRole('button', { name: 'Release number', exact: true }).click()
  await shot('14-release-confirmation')
  await page.getByRole('dialog').getByRole('button', { name: 'Release number', exact: true }).click()
  await page.getByText('This number has been released.', { exact: false }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Save changes', exact: true }).count(), 0)
  pass('J14: saving preserves sending pause, release requires confirmation and removes controls')

  await open('/admin/phone-numbers/uk-sales', 'Sales')
  await page.getByLabel('Assigned team', { exact: true }).selectOption(otherTeamId)
  await page.getByRole('button', { name: 'Save changes', exact: true }).click()
  await page.getByText('Changing the team clears the responsible agent', { exact: false }).waitFor()
  await page.getByRole('button', { name: 'Confirm', exact: true }).click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await open('/comms/conversations/' + smsConversationId)
  await page.getByText('Delivery time', { exact: true }).first().waitFor()
  assert.equal(await page.getByRole('textbox', { name: 'Reply', exact: true }).count(), 0)
  await shot('15-reallocated-history')
  await control({ teamId: otherTeamId })
  await open('/admin/teams/' + otherTeamId + '/phone-numbers/uk-sales')
  await page.getByRole('heading', { name: 'Responsible agent', exact: true }).waitFor()
  assert.equal(await page.getByLabel('Allow the agent to reply automatically').isChecked(), false)
  await open('/comms/conversations/' + smsConversationId)
  assert.equal(await page.getByRole('textbox', { name: 'Reply', exact: true }).count(), 0)
  await page.getByText('Conversation could not be loaded.', { exact: false }).waitFor()
  assert.equal((await context.request.get(origin + '/api/comms/conversations/' + smsConversationId)).status(), 404)
  await control({ teamId, role: 'member' })
  await open('/admin/businesses')
  await page.getByText('Organisation administration access is required.', { exact: true }).waitFor()
  assert.equal(await page.getByText('UnlikeOtherAI Ltd', { exact: true }).count(), 0)
  await control({ role: 'admin' })
  await open('/admin/businesses', 'Our businesses')
  await page.getByText('UnlikeOtherAI Ltd', { exact: true }).waitFor()
  pass('J08/J15: reallocation preserves private history, removes agent, refuses member and permits admin')
  await control({ reset: true, role: 'owner', teamId })
  assert.deepEqual(errors, [], 'No browser runtime errors')
  assert.deepEqual(providerRequests, [], 'No provider requests from mock review')
  completed = true
} finally {
  await page.screenshot({ path: join(artifacts, 'last-state.png'), fullPage: true }).catch(() => {})
  await writeFile(join(artifacts, 'results.json'), JSON.stringify({
    revision, outcome: completed ? 'PASS' : 'FAIL', results, errors, providerRequests,
  }, null, 2))
  await browser.close()
}
