import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright-core'
import { resolveDevPorts } from '../../../scripts/dev-ports.mjs'
import { teamId, otherTeamId } from './seed.mjs'
import { smsConversationId } from './comms.mjs'
import { verifyRegionalPrices, verifyQuoteConsent } from './pricing.mjs'
import { verifyNumberPayments } from './payments.mjs'
import { verifyTeamPrepaid } from './prepaid.mjs'
import { verifyLegalDocuments } from './legal.mjs'
import { verifyApplicationRecovery } from './recovery.mjs'
import { verifyAdminDoorway, verifyUnconfigured, verifyOperatorBoundary } from './availability.mjs'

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
const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
context.on('request', (request) => {
  if (new URL(request.url()).hostname.endsWith('twilio.com')) providerRequests.push(request.method())
})
const page = await context.newPage()
page.setDefaultTimeout(20000)
page.setDefaultNavigationTimeout(90000)
page.on('pageerror', (error) => errors.push(String(error)))
const shot = (name) => page.screenshot({ path: join(artifacts, name + '.png'), fullPage: true, animations: 'disabled' })
const flowShot = async (name, scrollLabel) => {
  await page.getByText('Saving…', { exact: true }).first().waitFor({ state: 'hidden' })
  await page.getByText('Loading…', { exact: true }).first().waitFor({ state: 'hidden' })
  if (scrollLabel) await page.getByLabel(scrollLabel, { exact: true }).first().scrollIntoViewIfNeeded()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No phone overflow')
  await shot(name + '-phone')
  const desktop = await context.newPage()
  desktop.on('pageerror', (error) => errors.push(String(error)))
  await desktop.setViewportSize({ width: 1280, height: 900 })
  await desktop.goto(page.url())
  await desktop.getByRole('heading', { level: 1 }).waitFor()
  await desktop.getByText('Loading…', { exact: true }).first().waitFor({ state: 'hidden' })
  if (scrollLabel) await desktop.getByLabel(scrollLabel, { exact: true }).first().scrollIntoViewIfNeeded()
  await desktop.screenshot({ path: join(artifacts, name + '-desktop.png'), fullPage: true, animations: 'disabled' })
  await desktop.close()
}
const open = async (path, heading) => {
  await page.goto(origin + path)
  if (heading) await page.getByRole('heading', { name: heading, exact: true }).waitFor()
}
const wizardMove = async (name) => {
  const before = new URL(page.url()).searchParams.get('step')
  await page.getByRole('dialog', { name: 'Add number', exact: true }).getByRole('button', { name, exact: true }).click()
  await page.waitForURL((url) => url.searchParams.get('step') !== before)
  const step = new URL(page.url()).searchParams.get('step') ?? 'country'
  await page.locator('[data-sms-wizard-step="' + step + '"]').waitFor()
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
const availabilityOnly = process.argv.includes('--availability-only')
try {
  if (!process.argv.includes('--recovery-only')) {
    await verifyAdminDoorway({ page, origin, artifacts, control })
    pass('NAV-01: Phone numbers is its own Admin menu row at desktop and phone widths; a member has none')
    await verifyUnconfigured({ page, origin, artifacts, control })
    pass('Without the SMS provider every SMS screen settles into one explanation and nothing polls')
    await verifyOperatorBoundary({ page, origin, artifacts, control })
    pass('Provider Console guidance appears only for instance operators; clients retain destination and messaging controls')
  }
  if (!availabilityOnly && !process.argv.includes('--recovery-only')) {
  await page.setViewportSize({ width: 390, height: 844 })
  await verifyRegionalPrices({ page, origin, artifacts, control })
  pass('Regional final prices: GB/CZ at phone and desktop widths; mobile-only inventory, no private pricing disclosure')
  await verifyQuoteConsent({ page, origin, artifacts })
  pass('Changed quotes clear consent; expired and missing quotes block purchase without showing stale amounts')
  await verifyNumberPayments({ page, origin, artifacts, control })
  pass('Paid number journey: durable unpaid checkout, processing, verified payment and one explicit acquisition')
  await verifyTeamPrepaid({ page, origin, artifacts, control })
  pass('Team prepaid credits: add credit reservation, reload and retry lost response without reserving twice')
  if (!process.argv.includes('--billing-only')) {
  await verifyLegalDocuments({ page, origin, artifacts, control })
  pass('Document-type metadata renders address and identity attributes; evidence above5MB never uploads')
  await open('/admin/phone-numbers', 'Phone numbers')
  assert.equal(await page.getByRole('link', { name: 'Our businesses', exact: true }).count(), 0)
  await shot('01-numbers-home')
  await page.getByRole('button', { name: 'Add number', exact: true }).click()
  await page.getByRole('dialog', { name: 'Add number', exact: true }).waitFor()
  await page.getByLabel('Number country', { exact: true }).waitFor()
  assert.equal(await page.getByLabel('Legal business', { exact: true }).count(), 0)
  await flowShot('02-country-first')
  await page.keyboard.press('Escape')
  await page.waitForURL((url) => url.pathname === '/admin/phone-numbers')
  await page.getByRole('dialog', { name: 'Add number', exact: true }).waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: 'Add number', exact: true }).click()
  await page.getByRole('dialog', { name: 'Add number', exact: true }).waitFor()
  await page.getByLabel('Number country', { exact: true }).selectOption('GB')
  await wizardMove('Next')
  assert.equal(await page.getByLabel('Number country', { exact: true }).count(), 0)
  await page.getByRole('button', { name: 'Use a different business', exact: true }).waitFor()
  await flowShot('03-reuse-approval')
  await page.getByRole('button', { name: 'Use a different business', exact: true }).click()
  await page.getByLabel('Legal business', { exact: true }).waitFor()
  await flowShot('03-business-choice')
  await page.getByLabel('Legal business', { exact: true }).selectOption('new')
  await wizardMove('Next')
  await page.getByLabel(/^Legal business name/).waitFor()
  await page.getByLabel(/^Legal business name/).fill('Unsaved business')
  const draftUrl = page.url()
  await page.reload()
  assert.equal(await page.getByLabel(/^Legal business name/).inputValue(), 'Unsaved business')
  await page.getByRole('dialog', { name: 'Add number', exact: true }).getByRole('button', { name: 'Close', exact: true }).click()
  await page.getByRole('dialog', { name: 'Add number', exact: true }).waitFor({ state: 'hidden' })
  await page.goto(draftUrl)
  assert.equal(await page.getByLabel(/^Legal business name/).inputValue(), 'Unsaved business')
  await wizardMove('Back')
  await wizardMove('Next')
  assert.equal(await page.getByLabel(/^Legal business name/).inputValue(), 'Unsaved business')
  await page.getByLabel(/^Country of incorporation/).selectOption('GB')
  for (const [label, value] of [
    ['Legal business name', 'Sample partner Ltd'], ['Business registration number', 'DEMO-UK-003'],
    ['Registered business address', '20 Sample Road, London, SW1A 1AA'],
    ['Business website', 'https://example.com'], ['Authorised representative', 'Sam Example'],
    ['Representative’s work email', 'sam@example.com'], ['Registration authority', 'Companies House'],
    ['Representative’s mobile number', '+447700900900'],
  ]) await page.getByLabel(new RegExp('^' + label)).fill(value)
  assert.equal(await page.getByLabel(/^Business classification/).count(), 0)
  assert.equal(await page.getByLabel(/^Will numbers be assigned to end customers/).count(), 0)
  assert.equal(await page.locator('input[type=file]').count(), 0)
  assert.equal(await page.getByRole('tab', { name: /Identity check/ }).count(), 0)
  await page.getByText('Draft saved automatically.', { exact: true }).waitFor()
  await flowShot('04-business-details')
  await wizardMove('Next')
  assert.equal(await page.getByLabel('Application contact email', { exact: false }).inputValue(), 'sam@example.com')
  await page.getByLabel('Application contact email', { exact: false }).fill('applications@example.com')
  await page.getByText('Draft saved automatically.', { exact: true }).waitFor()
  await page.reload()
  assert.equal(await page.getByLabel('Application contact email', { exact: false }).inputValue(), 'applications@example.com')
  await flowShot('04-review-before-submit')
  await page.getByRole('button', { name: 'Submit sample application', exact: true }).click()
  await page.getByText('Twilio review is pending.', { exact: false }).waitFor()
  await flowShot('04-application-pending')
  await page.reload()
  await wizardMove('Back')
  assert.equal(await page.getByText('Direct customer', { exact: true }).count(), 0)
  await flowShot('04-new-business-application')
  pass('Country first, existing approval offered, new business collected once inside its application')

  await control({ reset: true, scenario: 'empty' })
  await open('/admin/phone-numbers/new', 'Add number')
  await page.getByLabel('Number country', { exact: true }).selectOption('CZ')
  assert.equal(await page.getByLabel('Legal business', { exact: true }).count(), 0)
  await flowShot('05-no-business')
  await wizardMove('Next')
  await flowShot('05-no-business-details')
  await page.getByLabel(/^Legal business name/).fill('First company Ltd')
  await page.getByLabel(/^Country of incorporation/).selectOption('GB')
  await page.getByLabel(/^Registered business address/).fill('10 Example Street, London, SW1A 1AA')
  await page.getByLabel(/^Business registration number/).fill('DEMO-FIRST')
  await page.getByLabel(/^Authorised representative/).fill('Alex Example')
  await page.getByLabel(/^Representative’s address/).fill('20 Example Street, London')
  for (const [label, name] of [['Business-register excerpt', 'register.pdf'],
    ['Representative’s identity', 'passport.pdf'], ['Authority to act for the business', 'authority.pdf']]) {
    const upload = page.waitForResponse((response) => response.url().endsWith('/documents') && response.status() === 200)
    await page.getByLabel('Upload ' + label, { exact: true }).setInputFiles({
      name, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 sample only'),
    })
    await page.getByRole('group', { name: label, exact: true }).getByRole('button', { name: 'Add document', exact: true }).click()
    await upload
    await page.getByRole('option', { name: name + ' · Ready', exact: true }).waitFor({ state: 'attached' })
  }
  const saved = page.waitForResponse((response) => response.url().endsWith('/draft') && response.status() === 200)
  await page.getByRole('button', { name: 'Save draft', exact: true }).click()
  await saved
  await flowShot('06-application-documents')
  await flowShot('06-document-controls', 'Business-register excerpt')
  const firstApplicationPath = new URL(page.url()).searchParams.get('application')
  await page.reload()
  assert.equal(await page.getByLabel(/^Legal business name/).inputValue(), 'First company Ltd')
  assert.ok(await page.getByRole('combobox', { name: 'Business-register excerpt', exact: true }).inputValue())
  await open('/admin/phone-numbers/new?country=CZ', 'Add number')
  await wizardMove('Next')
  await wizardMove('Next')
  await page.getByLabel(/^Legal business name/).waitFor()
  assert.equal(new URL(page.url()).searchParams.get('application'), firstApplicationPath)
  pass('No business starts its application directly; document uploads attach in place, persist and resume without duplicates')

  await control({ reset: true, scenario: 'single' })
  await open('/admin/phone-numbers/new?country=GB', 'Add number')
  assert.equal(await page.getByLabel('Legal business', { exact: true }).count(), 0)
  await wizardMove('Next')
  await flowShot('07-single-business')
  await wizardMove('Back')
  await page.getByLabel('Number country', { exact: true }).selectOption('DE')
  await page.waitForURL((url) => url.searchParams.get('country') === 'DE' && !url.searchParams.has('step'))
  await page.getByText('German mobile numbers require', { exact: false }).waitFor()
  await wizardMove('Next')
  assert.equal(await page.getByLabel('Legal business', { exact: true }).count(), 0)
  await flowShot('07-single-unapproved')
  await control({ reset: true })
  await open('/admin/phone-numbers/new?country=CZ', 'Add number')
  await wizardMove('Next')
  await page.getByLabel('Legal business', { exact: true }).selectOption('51116d69-9e0e-4605-8f3d-8f2cdd417736')
  await wizardMove('Next')
  await page.getByText('Twilio review is pending.', { exact: false }).waitFor()
  assert.ok(page.url().includes('application=fa3b0969-d3ce-477b-8931-9723e9fc3534'))
  pass('One business is selected automatically; existing pending country application resumes instead of duplicating')

  await open('/admin/phone-numbers/new?country=DE', 'Add number')
  await page.getByText('German mobile numbers require', { exact: false }).waitFor()
  await wizardMove('Next')
  await page.getByLabel('Legal business', { exact: true }).selectOption('5cc81f55-3405-45e7-8685-112fe460ffff')
  await wizardMove('Next')
  await page.getByLabel(/^Local business address in Germany/).fill('Sample Street 12, 10115 Berlin')
  await page.getByLabel(/^Business address country/).selectOption('DE')
  await page.getByRole('button', { name: 'Save draft', exact: true }).click()
  await page.getByRole('combobox', { name: 'German business evidence', exact: true }).waitFor()
  assert.equal(await page.getByRole('combobox', { name: 'German business evidence', exact: true })
    .locator('option').count(), 1, 'UK registration evidence is not compatible with the German requirement')
  await flowShot('08-german-evidence-required')
  await flowShot('08-german-document-controls', 'Upload German business evidence')
  assert.equal(await page.getByRole('tab', { name: /Choose number/ }).count(), 0)
  await open('/admin/phone-numbers/new?country=FR', 'Add number')
  await page.getByText('Current requirements have not been verified', { exact: false }).waitFor()
  assert.ok(await page.getByRole('button', { name: 'Next', exact: true }).isDisabled())
  await page.getByLabel('Number country', { exact: true }).selectOption('US')
  await page.getByText('No SMS-capable mobile-number inventory', { exact: false }).waitFor()
  assert.ok(await page.getByRole('button', { name: 'Next', exact: true }).isDisabled())
  pass('Country determines evidence; unverified requirements and unavailable inventory cannot create an application')

  await page.getByLabel('Number country', { exact: true }).selectOption('GB')
  await wizardMove('Next')
  await wizardMove('Back')
  assert.equal(await page.getByLabel('Number country', { exact: true }).inputValue(), 'GB')
  await wizardMove('Next')
  await wizardMove('Next')
  await page.getByRole('dialog', { name: 'Add number', exact: true }).waitFor()
  assert.equal(await page.getByRole('tablist', { name: 'Number setup steps', exact: true }).count(), 0)
  await flowShot('04-approved-purchase')
  await page.setViewportSize({ width: 1280, height: 900 })
  // The responsive shell remounts across layouts. Enter the form after the new layout loads.
  await page.reload()
  await page.getByLabel(/^Available mobile number/).selectOption('+44 7700 900789')
  await page.getByLabel(/^Number name/).fill('Partnerships')
  await page.getByLabel('Description', { exact: true }).fill('Partner enquiries')
  await page.getByRole('checkbox').check()
  assert.equal(await page.getByLabel(/^Available mobile number/).inputValue(), '+44 7700 900789')
  await wizardMove('Back')
  await wizardMove('Next')
  assert.equal(await page.getByLabel(/^Available mobile number/).inputValue(), '+44 7700 900789')
  assert.ok(await page.getByRole('checkbox').isChecked())
  assert.equal(await page.getByLabel(/^Number name/).inputValue(), 'Partnerships')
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

  await open('/admin/phone-numbers/applications/b4360372-a950-4de6-8d08-f0e2763777d6?step=verification')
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
  await control({ applicationId: 'b4360372-a950-4de6-8d08-f0e2763777d6', verificationState: 'expired' })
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

  await control({ applicationId: 'b4360372-a950-4de6-8d08-f0e2763777d6', status: 'rejected' })
  await page.reload()
  await chooseTab('Number setup steps', '1. Requirements')
  await page.getByText('Sample review: replace the illegible identity document.', { exact: true }).first().waitFor()
  await shot('06-application-action-needed')
  pass('J06: rejected application shows provider issue and correction form')

  await control({ applicationId: 'b4360372-a950-4de6-8d08-f0e2763777d6', status: 'expired' })
  await open('/admin/phone-numbers/applications/b4360372-a950-4de6-8d08-f0e2763777d6?step=review')
  await page.getByText('This approval has expired.', { exact: false }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Submit sample application', exact: true }).count(), 0)
  assert.equal(await page.getByRole('button', { name: 'Choose number', exact: true }).count(), 0)
  await page.setViewportSize({ width: 390, height: 844 })
  await flowShot('06-approval-expired')
  await page.setViewportSize({ width: 1280, height: 900 })
  pass('Expired approvals explain renewal limits and cannot be edited or used to buy numbers')

  await open('/admin/teams/' + teamId + '?tab=phoneNumbers')
  await page.getByText('Sales', { exact: true }).click()
  await page.getByRole('heading', { name: 'Responsible agent', exact: true }).waitFor()
  await shot('07-team-agent-assignment')
  await page.getByLabel('Allow the agent to reply automatically').uncheck()
  await page.getByRole('button', { name: 'Save assignment', exact: true }).click()
  await page.reload()
  assert.equal(await page.getByLabel('Allow the agent to reply automatically').isChecked(), false)
  await open('/admin/teams/' + otherTeamId + '/phone-numbers/fabd48a1-edf1-4c02-8d96-149f39809735')
  await page.getByText('Select this team in the team switcher', { exact: false }).waitFor()
  assert.equal(await page.getByText('Alex · client assistant', { exact: true }).count(), 0)
  pass('J09/J15: team-owned agent setting persists and another team detail is refused')

  await open('/admin/phone-numbers/fabd48a1-edf1-4c02-8d96-149f39809735?tab=destinations')
  assert.equal(await page.getByLabel('Allow sending to Germany').isDisabled(), true)
  await page.getByLabel('Allow sending to Czechia').click()
  await page.locator('input[aria-label="Allow sending to Czechia"]:not(:checked)').waitFor()
  await page.reload()
  assert.equal(await page.getByLabel('Allow sending to Czechia').isChecked(), false)
  await shot('08-destinations')
  await open('/admin/phone-numbers/fabd48a1-edf1-4c02-8d96-149f39809735?tab=messaging', 'Sales')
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
    ['/admin/phone-numbers/new', '10-country-first-phone'], ['/admin/phone-numbers', '11-numbers-phone'],
    ['/admin/phone-numbers/applications/b4360372-a950-4de6-8d08-f0e2763777d6?step=requirements', '12-application-phone'],
    ['/admin/teams/' + teamId + '/phone-numbers/fabd48a1-edf1-4c02-8d96-149f39809735', '13-agent-phone'],
    ['/admin/phone-numbers/fabd48a1-edf1-4c02-8d96-149f39809735?tab=destinations', '13-destinations-phone'],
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

  await open('/admin/phone-numbers/fabd48a1-edf1-4c02-8d96-149f39809735', 'Sales')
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
  await open('/admin/teams/' + otherTeamId + '/phone-numbers/fabd48a1-edf1-4c02-8d96-149f39809735')
  await page.getByRole('heading', { name: 'Responsible agent', exact: true }).waitFor()
  assert.equal(await page.getByLabel('Allow the agent to reply automatically').isChecked(), false)
  await open('/comms/conversations/' + smsConversationId)
  assert.equal(await page.getByRole('textbox', { name: 'Reply', exact: true }).count(), 0)
  await page.getByText('Conversation could not be loaded.', { exact: false }).waitFor()
  assert.equal((await context.request.get(origin + '/api/comms/conversations/' + smsConversationId)).status(), 404)
  await control({ teamId, role: 'member' })
  await open('/admin/phone-numbers')
  await page.getByText('Organisation administration access is required.', { exact: true }).waitFor()
  assert.equal(await page.getByText('UnlikeOtherAI Ltd', { exact: true }).count(), 0)
  await control({ role: 'admin' })
  await open('/admin/phone-numbers', 'Phone numbers')
  await page.getByText('UnlikeOtherAI Ltd', { exact: true }).first().waitFor()
  pass('J08/J15: reallocation preserves private history, removes agent, refuses member and permits admin')
  }
  }
  if (!availabilityOnly && !process.argv.includes('--billing-only')) {
  await verifyApplicationRecovery({ page, origin, artifacts, control })
  pass('Interrupted submissions survive reload, prevent duplicate submission and resume through the application')
  }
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
