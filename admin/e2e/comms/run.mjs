#!/usr/bin/env node
// Real admin router and components against test-scoped HTTP boundaries.
// Every Comms mutation is intercepted; no mailbox or CRM account is touched.
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

import { createCommsFixtures } from './fixtures.mjs'
import { adminUrl, startAdmin } from '../connected-mail/servers.mjs'

const shots = process.env.COMMS_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'comms-20260928', 'screenshots')
const assert = (value, message) => { if (!value) throw new Error(message) }

const createPage = async (browser, fixture, width, height) => {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 })
  await context.addInitScript(() => {
    localStorage.setItem('nessie.admin.token', 'connected-mail-e2e-token')
    class QuietWebSocket extends EventTarget {
      static OPEN = 1
      readyState = 1
      close() {}
      send() {}
    }
    window.WebSocket = QuietWebSocket
  })
  await context.route('**/api/**', (route, request) => fixture.respond(route, request))
  const page = await context.newPage()
  page.setDefaultTimeout(20_000)
  page.setDefaultNavigationTimeout(60_000)
  return { context, page }
}

const shot = (page, name) => page.screenshot({ path: join(shots, `${name}.png`), fullPage: true })

const run = async () => {
  await mkdir(shots, { recursive: true })
  const admin = await startAdmin()
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
  try {
    const fixture = createCommsFixtures()
    const { context, page } = await createPage(browser, fixture, 1440, 900)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.goto(`${adminUrl}/comms`, { waitUntil: 'domcontentloaded' })
    await page.getByText('Casey Morgan').first().waitFor()
    assert(await page.getByRole('navigation', { name: 'Clients' }).count() === 1,
      'Clients section menu label is missing')
    assert(await page.getByRole('link', { name: 'Clients', exact: true }).count() > 0,
      'Clients global doorway is missing')
    await shot(page, 'inbox-desktop')
    assert(await page.getByRole('link', { name: 'Mailboxes' }).count() > 0, 'Mailboxes doorway is missing')
    await page.locator('a[href^="/comms/conversations/"]').first().click()
    await page.getByRole('button', { name: 'Claim' }).click()
    await page.getByText('Alex Example').first().waitFor()
    await page.getByRole('button', { name: 'Earlier messages' }).click()
    await page.getByText('First contact on Friday.').waitFor()
    await page.getByRole('button', { name: 'No reply needed' }).click()
    await page.getByRole('button', { name: 'Restore reply needed' }).waitFor()
    await page.getByRole('button', { name: 'Restore reply needed' }).click()
    await page.getByRole('tab', { name: 'Internal note' }).click()
    await page.getByRole('textbox', { name: 'Internal note' }).fill('Ask Maya for the launch date.')
    await page.getByRole('button', { name: 'Add note' }).click()
    await page.getByText('Ask Maya for the launch date.').waitFor()
    await page.getByRole('tab', { name: 'Reply' }).click()
    await page.getByRole('textbox', { name: 'Reply' }).fill('Thanks, Casey. We are checking the launch date.')
    await page.getByRole('button', { name: 'Send reply' }).click()
    await page.getByText('Reply sent.').waitFor()
    await shot(page, 'conversation-desktop')
    await page.getByRole('link', { name: 'Customer details' }).click()
    await page.getByText('No customer linked').first().waitFor()
    await shot(page, 'customer-context-desktop')
    await page.getByRole('link', { name: 'Customers', exact: true }).click()
    await page.waitForURL('**/comms/customers')
    await page.getByRole('heading', { name: 'Customers' }).waitFor()
    await page.getByRole('link', { name: 'Casey Morgan' }).waitFor()
    await shot(page, 'customers-desktop')
    await page.goto(`${adminUrl}/comms/accounts`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('combobox', { name: 'Add a shared mailbox' }).selectOption(fixture.ids.mailbox)
    await page.getByRole('button', { name: 'Add mailbox' }).click()
    await page.locator(`a[href="/comms/accounts/${fixture.ids.mailbox}"]`).click()
    await page.getByRole('button', { name: 'Sync' }).click()
    await page.getByLabel('Inbox monitor').selectOption(fixture.ids.user)
    await page.getByLabel('Previous sender stopped at').fill('2026-09-28T09:00')
    await page.getByLabel('Handover reference').fill('handover-test-001')
    await shot(page, 'account-activation-evidence')
    await page.getByRole('button', { name: 'Activate sending' }).click()
    await page.getByText('Active').last().waitFor()
    const activation = fixture.calls.find((call) => call.pathname.endsWith('/activate'))
    assert(activation, 'Activation was not sent')
    const evidence = JSON.parse(activation.body)
    assert(evidence.handoverReference === 'handover-test-001', 'Handover evidence was lost')
    assert(evidence.priorSenderStoppedAt.endsWith('Z'), 'Stop time was not UTC')
    await shot(page, 'account-active')
    await page.goto(`${adminUrl}/comms/crm-settings`, { waitUntil: 'domcontentloaded' })
    await page.getByText('HubSpot').first().waitFor()
    await shot(page, 'crm-settings-desktop')
    await page.getByRole('radio', { name: 'DeepCRM' }).check()
    await page.getByText('DeepCRM is a separate service.').waitFor()
    assert(await page.getByRole('button', { name: 'Save CRM choice' }).isVisible(),
      'DeepCRM team setup action is missing')
    await shot(page, 'crm-settings-deepcrm-desktop')
    await page.goto(`${adminUrl}/comms/saved-replies`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { name: 'Saved replies' }).waitFor()
    await page.getByRole('link', { name: 'Launch update' }).waitFor()
    await shot(page, 'saved-replies-desktop')
    await page.getByRole('button', { name: 'New reply', exact: true }).click()
    await page.getByRole('dialog', { name: 'Create reply draft' }).waitFor()
    await shot(page, 'saved-reply-new-dialog-desktop')
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
    await page.getByRole('button', { name: 'Import', exact: true }).click()
    await page.getByRole('dialog', { name: 'Import source export' }).waitFor()
    await shot(page, 'saved-reply-import-dialog-desktop')
    await page.keyboard.press('Escape')
    await page.getByRole('combobox', { name: 'Team' }).selectOption(fixture.ids.otherTeam)
    await page.getByText('This team has no Knowledge space for replies.').waitFor()
    assert(await page.getByRole('link', { name: 'Launch update' }).count() === 0,
      'A saved reply from another team remained visible after switching team')
    await page.getByRole('combobox', { name: 'Team' }).selectOption(fixture.ids.team)
    await page.getByRole('link', { name: 'Launch update' }).waitFor()
    await page.goto(`${adminUrl}/comms/conversations/${fixture.ids.conversation}`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Saved replies' }).click()
    await page.getByRole('button', { name: /Launch update/ }).click()
    await page.waitForFunction(() => document.querySelector('textarea[aria-label="Reply"]')?.value
      .includes('We will share the launch date when it is confirmed.'))
    assert((await page.getByRole('textbox', { name: 'Reply' }).inputValue())
      .includes('We will share the launch date when it is confirmed.'),
    'The selected published Knowledge reply did not enter the composer')
    await shot(page, 'saved-reply-in-composer-desktop')
    assert(await page.getByRole('button', { name: 'Save as reply' }).isEnabled(),
      'Save as reply is unavailable for an editable reply draft')
    await page.getByRole('button', { name: 'Save as reply' }).click()
    await page.getByText('Review and edit the reply for this team').waitFor()
    assert((await page.locator('#saved-reply-body').inputValue())
      .includes('We will share the launch date when it is confirmed.'),
    'The staff response was not offered for review')
    await page.getByRole('textbox', { name: 'Reply title' }).fill('Approved launch guidance')
    await page.locator('#saved-reply-body')
      .fill('Share the launch date after confirmation.')
    await shot(page, 'save-as-reply-draft-desktop')
    assert(errors.length === 0, `Desktop browser errors: ${errors.join('\n')}`)
    assert(fixture.shell.unhandled.length === 0, `Unexpected shell requests: ${JSON.stringify(fixture.shell.unhandled)}`)
    await page.getByRole('button', { name: 'Save draft' }).click()
    await page.waitForFunction(() => window.location.pathname.startsWith('/knowledge-base/spaces/'))
    assert(fixture.savedDrafts.length === 1, 'Reviewed reply did not create a Knowledge draft')
    assert(fixture.savedDrafts[0].body === 'Share the launch date after confirmation.',
      `Saved reply body differs from the reviewed text: ${JSON.stringify(fixture.savedDrafts[0])}`)
    assert(fixture.savedDrafts[0].labels.includes('comms-saved-reply'),
      'Saved reply draft is missing the canonical Knowledge label')
    await context.close()

    const phoneFixture = createCommsFixtures()
    const phone = await createPage(browser, phoneFixture, 320, 700)
    await phone.page.goto(`${adminUrl}/comms`, { waitUntil: 'domcontentloaded' })
    await phone.page.getByText('Casey Morgan').first().waitFor()
    await shot(phone.page, 'inbox-phone-320')
    await phone.page.getByRole('button', { name: 'Open navigation' }).click()
    const clientsMenu = phone.page.getByRole('navigation', { name: 'Clients' })
    await clientsMenu.waitFor()
    await phone.page.waitForFunction(() => {
      const menu = document.querySelector('nav[aria-label="Clients"]')
      return menu && menu.getBoundingClientRect().left >= -1
    })
    await shot(phone.page, 'clients-menu-phone-320')
    await clientsMenu.getByRole('link', { name: 'Customers' }).click()
    await phone.page.waitForURL('**/comms/customers')
    await phone.page.getByRole('heading', { name: 'Customers' }).waitFor()
    await phone.page.goBack()
    await phone.page.getByText('Casey Morgan').first().waitFor()
    await phone.page.locator('a[href^="/comms/conversations/"]').first().click()
    await phone.page.getByRole('textbox', { name: 'Reply' }).fill('Phone draft stays with this conversation.')
    await shot(phone.page, 'conversation-phone-320')
    const overflow = await phone.page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
    assert(!overflow, '320px conversation overflows horizontally')
    await phone.page.getByRole('link', { name: 'Customer details' }).click()
    await shot(phone.page, 'customer-context-phone-320')
    await phone.page.goBack()
    await phone.page.getByRole('textbox', { name: 'Reply' }).waitFor()
    assert(await phone.page.getByRole('textbox', { name: 'Reply' }).inputValue() ===
      'Phone draft stays with this conversation.', 'Reply draft was lost after Back')
    await phone.page.goto(`${adminUrl}/comms/saved-replies`, { waitUntil: 'domcontentloaded' })
    await phone.page.getByRole('link', { name: 'Launch update' }).waitFor()
    await shot(phone.page, 'saved-replies-phone-320')
    assert(!await phone.page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),
      '320px Saved replies directory overflows horizontally')
    await phone.context.close()
    process.stdout.write(`Comms browser workflow passed. Screenshots: ${shots}\n`)
  } finally {
    await browser.close()
    await admin.stop()
  }
}

run().catch((error) => { process.stderr.write(`${error.stack || error}\n`); process.exitCode = 1 })
