#!/usr/bin/env node
// Admin › Email addresses, walked in the real admin application.
//
//   pnpm --filter @nessie/admin test:e2e:email-addresses
//
// What this proves is the guided flow a person goes through: from the list,
// Add email address connects the address for the team they are working in,
// then asks which agents may use it and whether customers are answered from it
// in Clients — each answer a real write — and ends where the person chose. The
// API is intercepted (a real connect needs a real mail server), so the
// assertions check what was posted as well as what was shown.

import { mkdir, rm } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

import { createEmailAddressFixtures } from './fixtures.mjs'
import { adminUrl, FIRST_PAGE_TIMEOUT_MS, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { waitForStackSettled } from '../navigation/lib/freeze.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const screenshots = resolve(here, '..', '..', '..', 'e2e', 'screenshots', 'email-addresses')
const chromiumPath = process.env.CHROMIUM_PATH?.trim() || undefined
const viewports = {
  desktop: { height: 900, width: 1280 },
  phone: { height: 844, width: 390 },
}

const assert = (condition, message) => {
  if (!condition) throw new Error(message)
}

const run = async () => {
  await rm(screenshots, { force: true, recursive: true })
  await mkdir(screenshots, { recursive: true })

  const admin = await startAdmin()
  const browser = await chromium.launch({
    ...(chromiumPath ? { executablePath: chromiumPath } : {}),
    headless: true,
  })
  const failures = []
  const check = async (name, body) => {
    try {
      await body()
      process.stdout.write(`  ✔ ${name}\n`)
    } catch (error) {
      failures.push(`${name}: ${error.message}`)
      process.stdout.write(`  ✖ ${name}\n    ${error.message}\n`)
    }
  }

  const newPage = async (fixture, viewport = 'desktop') => {
    const context = await browser.newContext({
      deviceScaleFactor: 2,
      locale: 'en-GB',
      viewport: viewports[viewport],
    })
    await context.addInitScript(() => {
      localStorage.setItem('nessie.admin.token', 'email-addresses-e2e-token')
      class QuietWebSocket extends EventTarget {
        static CONNECTING = 0
        static OPEN = 1
        static CLOSING = 2
        static CLOSED = 3
        readyState = QuietWebSocket.OPEN
        close() { this.readyState = QuietWebSocket.CLOSED; this.dispatchEvent(new Event('close')) }
        send() {}
      }
      window.WebSocket = QuietWebSocket
    })
    await context.route('**/api/**', (route, request) => fixture.respond(route, request))
    const page = await context.newPage()
    const shot = (name) => page.screenshot({ path: resolve(screenshots, `${viewport}-${name}.png`), fullPage: true })
    return { close: () => context.close(), page, shot }
  }

  // A cold dev server compiles the whole shell for the first page it serves.
  const openList = async (page) => {
    await page.goto(`${adminUrl}/admin/email-addresses`, { timeout: FIRST_PAGE_TIMEOUT_MS })
    await page.getByRole('heading', { name: 'Email addresses' }).first().waitFor({ timeout: FIRST_PAGE_TIMEOUT_MS })
  }

  const connectThroughWizard = async (page, fixture) => {
    await page.getByRole('button', { name: 'Add address' }).first().click()
    await page.waitForURL(/\/admin\/email-addresses\/new$/)
    const dialog = page.getByRole('dialog', { name: 'Connect email' })
    await dialog.waitFor()
    await dialog.getByPlaceholder('name@company.com').fill('support@example.com')
    await dialog.getByRole('button', { name: 'Continue' }).click()
    await dialog.getByLabel('Password').fill('correct horse')
    await dialog.getByRole('button', { exact: true, name: 'Connect' }).click()
    await page.getByRole('dialog', { name: 'Which agents can use it?' }).waitFor()
    const [attempt] = fixture.connectAttempts
    assert(attempt?.scope === 'team', `the address was connected for ${attempt?.scope}, not the team`)
    assert(attempt?.teamId === fixture.ids.team, 'the address was not connected for the selected team')
  }

  try {
    await warmAdmin(browser, '/admin/email-addresses')
    for (const viewport of ['desktop', 'phone']) {
      await check(`${viewport}: an empty list says what to do and adds the address through every step`, async () => {
        const fixture = createEmailAddressFixtures()
        const { close, page, shot } = await newPage(fixture, viewport)
        try {
          await openList(page)
          await page.getByText('No email addresses yet.', { exact: false }).waitFor()
          await page.getByText('Team: Support').waitFor()
          await waitForStackSettled(page)
          await shot('01-empty')

          await connectThroughWizard(page, fixture)
          const agents = page.getByRole('dialog', { name: 'Which agents can use it?' })
          await agents.getByText('waits for your approval', { exact: false }).waitFor()
          await agents.getByText('Support Bot').waitFor()
          await shot('02-agents')
          await agents.getByRole('switch').first().click()
          await agents.getByRole('switch', { checked: true }).first().waitFor()
          const [grant] = fixture.grantWrites
          assert(grant?.accountId === `mailbox:${fixture.ids.mailbox}`, 'the grant did not name the new address')
          assert(grant?.allowed === true, 'switching an agent on did not allow it')
          await agents.getByRole('button', { name: 'Continue' }).click()

          const clients = page.getByRole('dialog', { name: 'Answer customers from it?' })
          await clients.getByText('Replying from the Clients inbox starts switched off', { exact: false }).waitFor()
          await shot('03-clients')
          await clients.getByRole('button', { name: 'Not now' }).click()

          await page.waitForURL(/\/admin\/email-addresses$/)
          await page.getByRole('dialog').waitFor({ state: 'detached' })
          await page.getByText('support@example.com').first().waitFor()
          assert(fixture.enrolments.length === 0, 'Not now still added the address to Clients')
          await waitForStackSettled(page)
          await shot('04-listed')

          await page.getByText('support@example.com').first().click()
          await page.waitForURL(/\/admin\/email-addresses\/mailbox:/)
          await page.getByText('Agents with access').first().waitFor()
          // The address's own controls, from the connection it was added as.
          await page.getByRole('button', { name: 'Disconnect' }).first().waitFor()
          await waitForStackSettled(page)
          await shot('05-address')
        } finally {
          await close()
        }
      })
    }

    for (const viewport of ['desktop', 'phone']) {
      await check(`${viewport}: personal Gmail and Outlook appear in the same email inventory`, async () => {
        const fixture = createEmailAddressFixtures({ native: true })
        const { close, page, shot } = await newPage(fixture, viewport)
        try {
          await openList(page)
          const gmail = page.getByRole('button', { name: 'Open My Gmail', exact: true })
          const outlook = page.getByRole('button', { name: 'Open My Outlook', exact: true })
          await gmail.waitFor()
          await outlook.waitFor()
          await shot('07-native-inventory')
          await gmail.click()
          await page.waitForURL(/\/admin\/email-addresses\/comms:/)
          await page.getByRole('button', { name: 'Whole mailbox', exact: true }).waitFor()
          await shot('08-native-settings')
        } finally { await close() }
      })
    }

    await check('Add to Clients enrols the new address and opens its channel', async () => {
      const fixture = createEmailAddressFixtures()
      const { close, page } = await newPage(fixture)
      try {
        await openList(page)
        await connectThroughWizard(page, fixture)
        await page.getByRole('dialog', { name: 'Which agents can use it?' })
          .getByRole('button', { name: 'Continue' }).click()
        await page.getByRole('dialog', { name: 'Answer customers from it?' })
          .getByRole('button', { name: 'Add to Clients' }).click()
        await page.waitForURL(/\/comms\/accounts\/66666666-6666-4666-8666-666666666666$/)
        assert(fixture.enrolments[0]?.mailboxConnectionId === fixture.ids.mailbox,
          'Clients was asked to enrol a different mailbox')
      } finally {
        await close()
      }
    })

    await check('cancelling before connecting returns to the list and posts nothing', async () => {
      const fixture = createEmailAddressFixtures()
      const { close, page } = await newPage(fixture)
      try {
        await page.goto(`${adminUrl}/admin/email-addresses/new`, { timeout: FIRST_PAGE_TIMEOUT_MS })
        const dialog = page.getByRole('dialog', { name: 'Connect email' })
        await dialog.waitFor({ timeout: FIRST_PAGE_TIMEOUT_MS })
        await dialog.getByRole('button', { name: 'Cancel' }).click()
        await page.waitForURL(/\/admin\/email-addresses$/)
        await page.getByRole('dialog').waitFor({ state: 'detached' })
        assert(fixture.connectAttempts.length === 0, 'a cancelled flow still connected an address')
      } finally {
        await close()
      }
    })

    for (const viewport of ['desktop', 'phone']) {
      await check(`${viewport}: a member adds a restricted Gmail channel from Clients`, async () => {
        const fixture = createEmailAddressFixtures({ admin: false, google: true })
        const { close, page, shot } = await newPage(fixture, viewport)
        try {
          await page.goto(`${adminUrl}/comms/accounts`, { timeout: FIRST_PAGE_TIMEOUT_MS })
          await page.getByRole('button', { name: 'Add channel', exact: true }).first().click()
          await page.getByTestId('add-channel-mailbox').click()
          const mail = page.getByRole('dialog', { name: 'Connect email' })
          await mail.getByPlaceholder('name@company.com').fill('fixture.sender@gmail.com')
          await mail.getByRole('button', { name: 'Continue', exact: true }).click()
          await mail.getByRole('heading', { name: 'App-specific password' }).waitFor()
          await mail.getByLabel('Password').fill('abcdefghijklmnop')
          await mail.getByRole('button', { name: 'Connect', exact: true }).click()
          const clients = page.getByRole('dialog', { name: 'Answer customers from it?' })
          await clients.getByText('You’ll be the channel manager', { exact: false }).waitFor()
          await shot('restricted-clients-audience')
          await clients.getByRole('button', { name: 'Add to Clients', exact: true }).click()
          await page.waitForURL(`**/comms/accounts/${fixture.ids.endpoint}`)
          assert(fixture.connectAttempts[0]?.clientsOnly === true, 'connection did not request restricted Clients access')
          assert(fixture.connectAttempts[0]?.teamId === fixture.ids.team, 'connection omitted the selected team')
          assert(fixture.enrolments[0]?.mailboxConnectionId === fixture.ids.mailbox, 'enrollment picked a different mailbox')
          assert(fixture.oauthAttempts.length === 0, 'restricted flow started personal Google OAuth')
          assert(fixture.grantWrites.length === 0, 'restricted flow granted ordinary Mail access')
        } finally { await close() }
      })
    }

    for (const viewport of ['desktop', 'phone']) {
      await check(`${viewport}: a member can open personal email settings from Admin`, async () => {
        const fixture = createEmailAddressFixtures({ admin: false, native: true })
        const { close, page, shot } = await newPage(fixture, viewport)
        try {
          await page.goto(`${adminUrl}/admin`, { timeout: FIRST_PAGE_TIMEOUT_MS })
          const adminMenu = page.getByRole('navigation', { name: 'Admin', exact: true })
          await adminMenu.getByRole('link', { name: 'Email addresses', exact: true }).click()
          await page.waitForURL(/\/admin\/email-addresses$/)
          const gmail = page.getByRole('button', { name: 'Open My Gmail', exact: true })
          await gmail.waitFor()
          const personal = page.getByRole('button', { name: 'Connect personal email', exact: true })
          await personal.waitFor()
          assert(await page.getByRole('heading', { name: 'Email addresses', exact: true }).first()
            .evaluate((title) => title.scrollWidth <= title.clientWidth), 'The email settings title was clipped')
          assert(await adminMenu.getByRole('link', { name: 'Phone numbers', exact: true }).count() === 0,
            'Phone numbers appeared for a member')
          assert(await page.getByRole('button', { name: 'Add address' }).count() === 0,
            'A member saw the team setup action')
          await shot('06-member')
          await personal.click()
          const chooser = page.getByRole('dialog', { name: 'Connect a mailbox' })
          await chooser.waitFor()
          await page.keyboard.press('Escape')
          await chooser.waitFor({ state: 'detached' })

          await gmail.click()
          const folderActions = page.getByRole('button', { name: 'Whole mailbox', exact: true })
          await folderActions.click()
          await page.getByRole('menuitemradio', { name: 'No action' }).waitFor()
          await page.goto(`${adminUrl}/admin/email-addresses?tab=signature`)
          await gmail.waitFor()
          assert(await page.getByRole('tab', { name: 'Company signature' }).count() === 0,
            'A member could open the company signature')
          await page.goto(`${adminUrl}/admin/email-addresses/new`)
          await page.getByText('Only organisation owners and admins can add team email addresses.').waitFor()
          assert(await page.getByRole('dialog', { name: 'Connect email' }).count() === 0,
            'A member could open the team setup wizard by URL')
          assert(fixture.accountReads.length > 0 && fixture.accountReads.every((scope) => scope === 'me'),
            'A member requested account records outside their own scope')
        } finally {
          await close()
        }
      })
    }
  } finally {
    await browser.close()
    await admin.stop()
  }

  if (failures.length > 0) {
    process.stderr.write(`\n${failures.length} email-addresses check(s) failed:\n${failures.join('\n')}\n`)
    process.exit(1)
  }
  process.stdout.write(`\nemail-addresses: all checks passed; screenshots in ${screenshots}\n`)
}

await run()
