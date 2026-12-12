import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright-core'
import { resolveDevPorts } from '../../../scripts/dev-ports.mjs'
import { teamId, otherTeamId } from './seed.mjs'
import { smsConversationId, smsEndpointId } from './comms.mjs'
import { verifyCapabilityPurchases } from './capabilities.mjs'
import { verifyCountryPicker } from './country-picker.mjs'
import { verifyRegionalPrices, verifyQuoteConsent } from './pricing.mjs'
import {
  verifyCheckoutReturn, verifyNumberPayments, verifyPaymentPreparing, verifyRegionDoorway, verifySeveralNumbers,
} from './payments.mjs'
import { verifyTeamPrepaid } from './prepaid.mjs'
import { verifyLegalDocuments } from './legal.mjs'
import { verifyMetadataRecovery } from './metadata-recovery.mjs'
import { verifyDraftHardening } from './draft-hardening.mjs'
import { verifyApplicationRecovery } from './recovery.mjs'
import { verifyAdminDoorway, verifyUnconfigured, verifyOperatorBoundary } from './availability.mjs'
import { verifyWizardJourneys } from './wizard.mjs'
import { verifyApplicationCancellation } from './cancellation.mjs'
import { verifyEvaluationFeedback } from './evaluation-feedback.mjs'
import { verifySmsRealtime } from './realtime.mjs'
import { verifyFirstMessages } from './first-messages.mjs'
import { verifyVoiceDestination } from './voice-destination.mjs'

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
const context = await browser.newContext({
  viewport: { width: 390, height: 844 }, locale: 'en-GB',
  // The buyer has already started Clients, including on teams with no channels yet.
  storageState: {
    cookies: [],
    origins: [{ origin, localStorage: [{ name: 'nessie.admin.clients.trial-started', value: 'true' }] }],
  },
})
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
  if (heading) await page.getByRole('heading', { name: heading, exact: true }).waitFor({ timeout: 90_000 })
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
const numberSetupOnly = process.argv.includes('--number-setup-only')
const voiceDestinationOnly = process.argv.includes('--voice-destination-only')
const legalOnly = process.argv.includes('--legal-only')
const firstMessagesOnly = process.argv.includes('--first-messages-only')
const prepaidOnly = process.argv.includes('--prepaid-only')
try {
  if (process.argv.includes('--country-picker-only')) {
    await verifyCountryPicker({ page, origin, artifacts, control })
    pass('Country selection, address and stock filters, preview counts, tooltips, touch, keyboard and read recovery')
  } else if (process.argv.includes('--capabilities-only')) {
    await verifyCapabilityPurchases({ page, origin, control })
    pass('Capability-matched numbers, cross-border applications and type-specific checkout')
    await verifyRegionalPrices({ page, origin, artifacts, control })
    await verifyQuoteConsent({ page, origin, artifacts })
    pass('Desktop and phone prices, missing quotes, expiry and refresh')
  } else if (process.argv.includes('--wizard-only')) {
    await verifyWizardJourneys({ page, control, open, shot, flowShot, wizardMove, pass })
  } else if (legalOnly) {
    await verifyLegalDocuments({ page, origin, artifacts, control })
    pass('Business address validation is inline at phone and desktop widths')
  } else if (firstMessagesOnly) {
    await verifyFirstMessages({ page, origin, artifacts, control })
    pass('First SMS and email validation and send journeys pass at phone and desktop widths')
  } else if (prepaidOnly) {
    await verifyTeamPrepaid({ page, origin, artifacts, control })
    pass('Team prepaid validation and recovery journeys pass at phone and desktop widths')
  } else if (voiceDestinationOnly) {
    await verifyVoiceDestination({ page, origin, artifacts, control })
    pass('Voice and SMS agent choices persist independently on selected-team number detail')
  } else {
  if (!numberSetupOnly && !process.argv.includes('--recovery-only')) {
    await verifyAdminDoorway({ page, origin, artifacts, control })
    pass('NAV-01: Phone numbers is its own Admin menu row at desktop and phone widths; a member has none')
    await verifyUnconfigured({ page, origin, artifacts, control })
    pass('Without the SMS provider every SMS screen settles into one explanation and nothing polls')
    await verifyOperatorBoundary({ page, origin, artifacts, control })
    pass('Provider controls are absent; the destination uses shared Clients and agent identities')
  }
  if (numberSetupOnly) {
    await verifyOperatorBoundary({ page, origin, artifacts, control })
    await verifyVoiceDestination({ page, origin, artifacts, control })
    pass('Voice and SMS agent choices persist independently on selected-team number detail')
    await verifyNumberPayments({ page, origin, artifacts, control })
    await verifyFirstMessages({ page, origin, artifacts, control })
    await verifySmsRealtime({ page, origin, artifacts, control })
    pass('Selected team, automatic setup, incoming destination icons, agent/inbox persistence and support')
  }
  if (!numberSetupOnly && !availabilityOnly && !process.argv.includes('--recovery-only')) {
  await page.setViewportSize({ width: 390, height: 844 })
  await verifyCountryPicker({ page, origin, artifacts, control })
  await verifyCapabilityPurchases({ page, origin, control })
  await verifyRegionalPrices({ page, origin, artifacts, control })
  pass('Regional final prices: GB/CZ at phone and desktop widths; mobile inventory, no private pricing disclosure')
  await verifyQuoteConsent({ page, origin, artifacts })
  pass('Changed quotes clear consent; expired and missing quotes block purchase without showing stale amounts')
  await verifyNumberPayments({ page, origin, artifacts, control })
  pass('Paid number journey: durable unpaid checkout, processing, verified payment and one explicit acquisition')
  await verifySeveralNumbers({ page, origin, artifacts, control })
  pass('Several numbers: one purchase and one payment each, one Done once every payment has settled')
  await verifyPaymentPreparing({ page, origin, artifacts, control })
  pass('A payment page not readable yet right after the purchase is prepared, not interrupted; a resumed visit says so')
  await verifyCheckoutReturn({ page, origin, control })
  pass('A return from the number checkout reopens its payment step; with nothing held it is Phone numbers')
  await verifyRegionDoorway({ page, origin, artifacts, control })
  pass('Prices waiting for the billing region offer the region choice in the step, then carry on')
  await verifyTeamPrepaid({ page, origin, artifacts, control })
  pass('Team prepaid credits: add credit reservation, reload and retry lost response without reserving twice')
  if (!process.argv.includes('--billing-only')) {
  await verifyLegalDocuments({ page, origin, artifacts, control })
  pass('Document-type metadata renders address and identity attributes; evidence above5MB never uploads')
  const purchasedNumberPath = await verifyWizardJourneys({ page, control, open, shot, flowShot, wizardMove, pass })

  // Evidence already on file is chosen without asking: every requirement shows one row with Replace.
  await open('/admin/phone-numbers/applications/b4360372-a950-4de6-8d08-f0e2763777d6?step=requirements')
  for (const [label, name] of [['Business registration document', 'Sample Companies House extract.pdf'],
    ['Government-issued ID or Passport', 'Sample representative ID.pdf'], ['Power of attorney', 'Sample director authority.pdf'],
    ['Business address', 'Business address']]) {
    const group = page.getByRole('group', { name: label, exact: true })
    await group.getByText(name, { exact: true }).waitFor()
    await group.getByRole('button', { name: 'Replace', exact: true }).waitFor()
  }
  assert.equal(await page.locator('input[type=file]').count(), 0, 'No upload form while evidence is on file')
  await page.getByText('Draft saved automatically.', { exact: true }).waitFor()
  await shot('05-documents-auto-selected-phone')
  await page.setViewportSize({ width: 1280, height: 900 })
  await shot('05-documents-auto-selected-desktop')
  await page.getByRole('group', { name: 'Government-issued ID or Passport', exact: true }).getByRole('button', { name: 'Replace' }).click()
  await page.getByLabel('Upload Government-issued ID or Passport', { exact: true }).waitFor()
  await page.getByRole('group', { name: 'Government-issued ID or Passport', exact: true }).getByRole('button', { name: 'Cancel' }).click()
  pass('Saved evidence of an accepted type is used without asking; Replace opens the upload form')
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
  await page.getByText('The provider review is pending.', { exact: false }).waitFor()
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
  const destination = page.getByRole('button', { name: 'Where should incoming texts go?', exact: true })
  await destination.click()
  await page.getByRole('menuitem', { name: 'Clients inbox', exact: true }).click()
  await destination.getByText('Clients inbox', { exact: true }).waitFor()
  await page.reload()
  await destination.getByText('Clients inbox', { exact: true }).waitFor()
  await open('/admin/teams/' + otherTeamId + '/phone-numbers/fabd48a1-edf1-4c02-8d96-149f39809735')
  await page.getByText('Select this team in the team switcher', { exact: false }).waitFor()
  assert.equal(await page.getByText('Alex · client assistant', { exact: true }).count(), 0)
  pass('J09/J15: team-owned agent setting persists and another team detail is refused')

  await open('/admin/phone-numbers/fabd48a1-edf1-4c02-8d96-149f39809735')
  await page.getByRole('link', { name: 'support@nessie.works', exact: true }).waitFor()
  assert.equal(await page.getByLabel('Queue validity (seconds)', { exact: true }).count(), 0)
  assert.equal(await page.getByRole('tab', { name: 'Destinations', exact: true }).count(), 0)
  await shot('08-number-destination')
  pass('J10/J11: incoming destination belongs to the team; international texting goes through support')

  await open('/comms/inbox?view=all&endpoint=' + smsEndpointId)
  const smsRow = page.locator('a.comms-queue-row[href^="/comms/conversations/' + smsConversationId + '"]')
  await smsRow.click()
  await page.waitForURL('**/' + smsConversationId + '*')
  await page.getByRole('textbox', { name: 'Reply', exact: true }).waitFor()
  await page.getByRole('textbox', { name: 'Reply', exact: true }).fill('Hello, your order will arrive tomorrow.')
  await page.getByTestId('sms-segments').filter({ hasText: 'Estimated SMS segments: 1' }).waitFor()
  await shot('09-existing-clients-sms')
  pass('J12: SMS opens in the existing Clients conversation and composer')

  // Texting a customer first: the number with its country code and the words, then their conversation opens.
  await open('/comms/inbox')
  await page.getByRole('button', { name: 'New text message', exact: true }).click()
  const textDialog = page.getByRole('dialog', { name: 'Text a customer', exact: true })
  await textDialog.getByLabel(/^Mobile number/).fill('07700 900321')
  await textDialog.getByLabel(/^Message/).fill('Hello, your order is ready to collect.')
  await textDialog.getByRole('button', { name: 'Send', exact: true }).click()
  await textDialog.getByText('Enter the number with its country code', { exact: false }).waitFor()
  assert.equal(await textDialog.getByLabel(/^Message/).inputValue(), 'Hello, your order is ready to collect.')
  await textDialog.getByLabel(/^Mobile number/).fill('+44 7700 900321')
  // The refusal described what was sent; once the number is edited it goes, and it was never also a toast.
  assert.equal(await textDialog.getByText('Enter the number with its country code', { exact: false }).count(), 0)
  assert.equal(await page.getByText('Something went wrong', { exact: false }).count(), 0)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await shot('09-new-text-message')
  await textDialog.getByRole('button', { name: 'Send', exact: true }).click()
  await page.waitForURL('**/comms/conversations/' + smsConversationId + '*')
  pass('A person texts a customer first from the inbox; a number without its country code is refused in place')

  for (const width of [390, 800, 1280]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    for (const [path, name] of [
      ['/admin/phone-numbers/new', '10-country-first'], ['/admin/phone-numbers', '11-numbers'],
      ['/admin/phone-numbers/new?country=GB&application=9e90726b-163e-4bd9-869f-c986ae966e5e&step=chooseNumber',
        '11-choose-number'],
      ['/admin/phone-numbers/applications/b4360372-a950-4de6-8d08-f0e2763777d6?step=requirements', '12-application'],
      ['/admin/phone-numbers/applications/fa3b0969-d3ce-477b-8931-9723e9fc3534?step=review', '12-application-review'],
      ['/admin/teams/' + teamId + '/phone-numbers/fabd48a1-edf1-4c02-8d96-149f39809735', '13-agent'],
      ['/admin/phone-numbers/fabd48a1-edf1-4c02-8d96-149f39809735?tab=destinations', '13-destinations'],
      [purchasedNumberPath, '13-purchased-number'],
    ]) {
      await open(path)
      await page.getByRole('heading', { level: 1 }).waitFor()
      await page.getByText('Loading…', { exact: true }).first().waitFor({ state: 'hidden' })
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        'No page-level horizontal overflow at ' + width + ' px on ' + path)
      await shot(name + '-' + width)
    }
  }
  pass('J16: SMS routes render without horizontal overflow at 390, 800 and 1280 px')
  await page.setViewportSize({ width: 1280, height: 900 })
  await open('/admin/phone-numbers', 'Phone numbers')
  await shot('13-numbers-desktop')
  await open(purchasedNumberPath, 'Partnerships')
  assert.equal(await page.getByRole('checkbox', { name: 'Allow calls' }).count(), 0)
  await page.getByRole('button', { name: 'Which agent should answer calls?', exact: true })
    .getByText('Texts only', { exact: true }).waitFor()
  pass('A purchased voice-capable number starts with texts only until a call destination is chosen')
  await page.getByRole('button', { name: 'Pause sending', exact: true }).click()
  await page.getByRole('button', { name: 'Resume sending', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Edit number', exact: true }).click()
  const edit = page.getByRole('dialog', { name: 'Edit number', exact: true })
  // The name saves as the person leaves the field; the dialog has nothing to submit or cancel, only Close.
  await edit.getByLabel(/^Number name/).fill('Partnerships paused')
  await edit.getByLabel(/^Number name/).press('Tab')
  assert.equal(await edit.getByRole('button', { name: /^(Save changes|Save|Cancel)$/ }).count(), 0)
  await edit.getByText(/^(Saving…|Saved)$/).first().waitFor()
  await shot('14a-edit-number')
  await edit.getByRole('button', { name: 'Close', exact: true }).click()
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
  // Reallocation is an operator operation, not a second team choice in the customer form.
  const currentDirectory = (await (await context.request.get(origin + '/api/v1/comms/sms-administration/directory')).json()).data
  const currentNumber = currentDirectory.numbers.find((row) => row.id === 'fabd48a1-edf1-4c02-8d96-149f39809735')
  assert.equal((await context.request.post(origin + '/api/v1/comms/sms-administration/numbers/' + currentNumber.id + '/settings', {
    data: { revision: currentNumber.revision, name: currentNumber.name, description: currentNumber.description,
      teamId: otherTeamId },
  })).status(), 200)
  await open('/comms/conversations/' + smsConversationId)
  await smsRow.waitFor()
  assert.equal(await page.getByRole('textbox', { name: 'Reply', exact: true }).count(), 0)
  await shot('15-reallocated-history')
  await control({ teamId: otherTeamId })
  await open('/admin/teams/' + otherTeamId + '/phone-numbers/fabd48a1-edf1-4c02-8d96-149f39809735')
  await page.getByRole('button', { name: 'Where should incoming texts go?', exact: true })
    .getByText('Clients inbox', { exact: true }).waitFor()
  await open('/comms/conversations/' + smsConversationId)
  assert.equal(await page.getByRole('textbox', { name: 'Reply', exact: true }).count(), 0)
  await page.getByText('Conversation could not be loaded.', { exact: false }).waitFor()
  assert.equal((await context.request.get(origin + '/api/v1/comms/conversations/' + smsConversationId)).status(), 404)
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
  if (!numberSetupOnly && !availabilityOnly && !process.argv.includes('--billing-only')) {
  await verifyEvaluationFeedback({ page, origin, artifacts, control })
  pass('Saved representative names retain their values; document feedback recovers its scope and retires after edits')
  await verifyDraftHardening({ page, origin, artifacts, control })
  pass('Closed-form saves, queued evidence and conclusively failed payments remain recoverable')
  await verifyMetadataRecovery({ page, origin, artifacts, control })
  pass('Pending document and address requests preserve newer metadata')
  await verifyApplicationRecovery({ page, origin, artifacts, control })
  pass('Interrupted submissions survive reload, prevent duplicate submission and resume through the application')
  await verifyApplicationCancellation({ page, origin, artifacts, control })
  pass('An application under review is cancelled in Nessie, kept read-only, and started again prefilled')
  }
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
