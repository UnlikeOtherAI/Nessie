#!/usr/bin/env node
// Customer services in Clients, walked in a real browser against the Clients
// fixture (docs/standards/clients-services.md → "Admin surface"): the
// Services section on an email channel and on the website chat's page, adding
// a service (refused first, then added), editing one as it saves, turning one
// off, and the request lines under an Inbox message — at 1280 and 390 px.
// Screenshots go to CLIENTS_SERVICES_SHOTS_DIR as <viewport>-<screen>-<state>.png.
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'

import { REPO_ROOT } from '../navigation/lib/config.mjs'
import { adminUrl, startAdmin } from '../connected-mail/servers.mjs'
import { NOW, createServicesFixtures, svcIds, webIds } from './fixtures.mjs'

const shots = process.env.CLIENTS_SERVICES_SHOTS_DIR || join(REPO_ROOT, 'e2e', 'screenshots', 'clients-services')
// The name field's label carries the required mark.
const NAME_FIELD = /^Name\s*\*?$/
const VIEWPORTS = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } }

const assert = (value, message) => { if (!value) throw new Error(message) }
const waitFor = async (check, message) => {
  const deadline = Date.now() + 5_000
  while (Date.now() < deadline) {
    if (check()) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  assert(check(), message)
}

const createHarness = async (browser, { height, viewport, width }) => {
  const fixture = createServicesFixtures()
  const context = await browser.newContext({
    deviceScaleFactor: 1, locale: 'en-GB', timezoneId: 'Europe/London', viewport: { height, width },
  })
  await context.clock.setFixedTime(new Date(NOW))
  await context.addInitScript(() => {
    localStorage.setItem('nessie.admin.token', 'connected-mail-e2e-token')
    localStorage.setItem('nessie.language', 'en-GB')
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
  page.setDefaultTimeout(30_000)
  page.setDefaultNavigationTimeout(300_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(`pageerror: ${error}`))
  page.on('requestfailed', (request) => {
    // Only this admin's own requests count: an offline headless run cannot reach outside beacons.
    if (request.failure()?.errorText === 'net::ERR_ABORTED' || !request.url().startsWith(adminUrl)) return
    errors.push(`requestfailed: ${request.url()}: ${request.failure()?.errorText}`)
  })
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`)
  })
  const settle = async () => {
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(400)
  }
  return {
    errors, fixture, page, viewport,
    goto: async (path) => { await page.goto(`${adminUrl}${path}`, { timeout: 300_000, waitUntil: 'domcontentloaded' }) },
    shot: async (screen, state, { fullPage = true, target } = {}) => {
      await settle()
      if (width <= 800) {
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
        assert(!overflow, `${viewport} ${screen}-${state}: the page scrolls sideways`)
      }
      const path = join(shots, `${viewport}-${screen}-${state}.png`)
      if (target) await target.screenshot({ path })
      else await page.screenshot({ path, fullPage })
    },
    close: async () => {
      assert(errors.length === 0, `${viewport} browser errors:\n${errors.join('\n')}`)
      await context.close()
    },
  }
}

const walkEmailChannel = async (h) => {
  const { fixture, page } = h
  await h.goto(`/comms/accounts/${fixture.emailId}`)
  const section = page.getByTestId('channel-services')
  await section.getByText('Book a table').waitFor()
  const book = section.locator(`[data-service-id="${svcIds.book}"]`)
  await book.getByText('3 requests today').waitFor()
  await book.getByText('The team browser isn’t signed in to booking.example.com yet.').waitFor()
  await book.getByText(/The last request wasn’t approved in time/).waitFor()
  await section.locator(`[data-service-id="${svcIds.order}"]`).getByText('Connected app: 2 tools').waitFor()
  await section.getByRole('button', { name: 'Run it on my authority' }).waitFor()
  await section.scrollIntoViewIfNeeded()
  await h.shot('channel', 'services')

  // Adding: a press with nothing filled in names every missing rule; filled, it adds the service.
  await section.getByRole('button', { name: 'Add service', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Add a service' })
  await dialog.waitFor()
  await h.shot('add-dialog', 'empty', { fullPage: false })
  await dialog.getByRole('button', { name: 'Add service', exact: true }).click()
  await dialog.getByText('Give the service a name.').waitFor()
  await dialog.getByText('Add the website the job works on.').waitFor()
  await h.shot('add-dialog', 'refused', { fullPage: false })
  await dialog.getByRole('textbox', { name: NAME_FIELD }).fill('Rezervace')
  await dialog.getByRole('textbox', { name: 'Steps' }).fill('Otevři rezervace a zarezervuj stůl pro hosty.')
  await dialog.getByRole('textbox', { name: 'Name of detail 1' }).fill('Datum')
  await dialog.getByRole('combobox', { name: 'Kind of answer for Datum' }).selectOption('date')
  await dialog.getByRole('textbox', { name: 'Websites, one per line' }).fill('booking.example.com')
  await dialog.getByRole('radio', { name: 'Changes something' }).click()
  await dialog.getByRole('button', { name: 'Add service', exact: true }).click()
  await dialog.getByText(/isn’t a website address/).waitFor()
  await dialog.getByRole('textbox', { name: 'Websites, one per line' }).fill('https://Booking.Example.com/')
  await h.shot('add-dialog', 'filled', { fullPage: false })
  await dialog.getByRole('button', { name: 'Add service', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
  const added = fixture.sent('PUT', '').filter((input) => input?.name === 'Rezervace')
  assert(added.length === 1, `one service added: ${JSON.stringify(added)}`)
  assert(added[0].approval === 'ask', 'an acting service asks a person by default')
  assert(added[0].capability.origins[0] === 'https://booking.example.com', 'the origin is sent exact')
  assert(added[0].identity === 'sender', 'an email channel defaults to the customer writing')
  await section.getByText('Rezervace').waitFor()

  // Editing saves each change as it is made.
  await book.getByRole('button', { name: 'Edit Book a table' }).click()
  const edit = page.getByRole('dialog', { name: 'Edit Book a table' })
  await edit.waitFor()
  await edit.getByRole('textbox', { name: NAME_FIELD }).fill('Book a table tonight')
  await waitFor(() => fixture.sent('PUT', `/services/${svcIds.book}`)
    .some((input) => input?.name === 'Book a table tonight'), 'the rename was saved')
  await edit.getByRole('status').filter({ hasText: /Saved|Saving/ }).first().waitFor()
  await h.shot('edit-dialog', 'saved', { fullPage: false })
  await edit.getByRole('button', { name: 'Close' }).first().click()
  await edit.waitFor({ state: 'detached' })

  // The switch turns a service off at once.
  await section.getByRole('switch', { name: 'Check an order can be requested' }).click()
  await waitFor(() => fixture.sent('PUT', `/services/${svcIds.order}/pause`)
    .some((input) => input?.paused === true), 'the pause was sent')
  await section.locator(`[data-service-id="${svcIds.order}"]`).getByText('Turned off').waitFor()
  await section.scrollIntoViewIfNeeded()
  await h.shot('channel', 'services-changed')
}

const walkWebsiteChat = async (h) => {
  const { page } = h
  await h.goto(`/comms/accounts/${webIds.endpoint}`)
  await page.getByRole('main').getByText('Make it yours').first().waitFor()
  const section = page.getByTestId('channel-services')
  await section.getByText('Free tables tonight').waitFor()
  await section.getByText('Website visitors are anonymous, so this chat offers only services that anyone may use.')
    .waitFor()
  await section.scrollIntoViewIfNeeded()
  await h.shot('website-chat', 'services', { fullPage: false })
  await section.getByRole('button', { name: 'Add service', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Add a service' })
  await dialog.waitFor()
  const sender = dialog.getByRole('radio', { name: 'For the customer writing' })
  assert(await sender.isDisabled(), 'a website chat never offers a service for the customer writing')
  await dialog.getByText('Website visitors are anonymous, so a website chat offers only services for anyone.')
    .scrollIntoViewIfNeeded()
  await h.shot('website-chat', 'add-dialog', { fullPage: false })
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
}

const walkInbox = async (h) => {
  const { fixture, page } = h
  await h.goto(`/comms/conversations/${fixture.ids.conversation}`)
  const lines = page.getByTestId('service-requests')
  await lines.getByText('Waiting for a person to approve').waitFor()
  await lines.getByText('Done').waitFor()
  const links = await lines.getByRole('link', { name: 'Open' }).evaluateAll((items) => items.map((item) =>
    item.getAttribute('href') ?? ''))
  assert(links.some((href) => href.endsWith(`/comms/accounts/${fixture.emailId}/activity`)),
    `a waiting request opens the channel's activity: ${links}`)
  assert(links.some((href) => href.endsWith(`/activity?thread=${svcIds.thread}`)),
    `a request with a run opens its thread: ${links}`)
  await lines.scrollIntoViewIfNeeded()
  await h.shot('inbox', 'requests', { fullPage: false })
  const replyTab = page.getByRole('tab', { name: 'Reply', exact: true })
  if (await replyTab.count()) await replyTab.click()
  const insert = page.getByRole('button', { name: 'Insert template', exact: true })
  await insert.click()
  await page.getByRole('button', { name: /Service update/ }).waitFor()
  await h.shot('inbox', 'insert-template', { fullPage: false })
  await page.getByRole('button', { name: /Service update/ }).click()
  const editor = page.getByRole('textbox', { name: 'Reply', exact: true })
  assert(await editor.inputValue() === 'Hi Casey, your reference is {{reference}}.',
    'inserting an email template fills the known name and leaves the remaining field for the person')
  assert(fixture.sent('POST', '/reply').length === 0, 'inserting a template never sends it')
  const send = page.getByRole('button', { name: 'Send', exact: true })
  assert(await send.isDisabled(), 'an inserted template with an unresolved field cannot be sent')
  await page.getByText('Fill in reference before sending.', { exact: true }).waitFor()
  await h.shot('inbox', 'template-inserted', { fullPage: false })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => document.querySelector('textarea[aria-label="Reply"]')?.value
    === 'Hi Casey, your reference is {{reference}}.')
  assert(await send.isDisabled(), 'the unfinished template remains blocked after restoring the saved draft')
  await editor.fill('Hi Casey, your reference is ABC123.')
  assert(!await send.isDisabled(), 'filling the template’s remaining field enables Send')
  await h.shot('inbox', 'template-filled', { fullPage: false })
  await editor.fill('')
  for (const name of ['Details A', 'Details B', 'Details C']) {
    await insert.click()
    await page.getByRole('button', { name: new RegExp(name) }).click()
  }
  const many = await editor.inputValue()
  assert(['a', 'b', 'c'].every((prefix) => many.includes(`{{bulk_${prefix}_13}}`)),
    'several inserted templates retain all forty-two unresolved fields')
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => document.querySelector('textarea[aria-label="Reply"]')?.value.includes('bulk_c_13'))
  assert(await send.isDisabled(), 'restoring more than forty inserted fields never removes the Send guard')
  await h.shot('inbox', 'many-template-fields', { fullPage: false })
  assert(fixture.sent('POST', '/reply').length === 0, 'neither template insertion nor draft reload sends a message')
}

const pass = async (browser, viewport) => {
  const harness = await createHarness(browser, { ...VIEWPORTS[viewport], viewport })
  try {
    await walkEmailChannel(harness)
    await walkWebsiteChat(harness)
    await walkInbox(harness)
    await harness.close()
  } catch (error) {
    await harness.page.screenshot({ path: join(shots, `FAILED-${viewport}.png`), fullPage: true }).catch(() => {})
    process.stderr.write(`${viewport} errors so far:\n${harness.errors.join('\n')}\n`)
    throw error
  }
  process.stdout.write(`  ${viewport} passed\n`)
}

const run = async () => {
  await mkdir(shots, { recursive: true })
  const admin = await startAdmin({ workspaceSources: true })
  const browser = withShellBoot(await chromium.launch(
    { headless: true, executablePath: process.env.CHROMIUM_PATH || undefined }))
  try {
    await pass(browser, 'desktop')
    await pass(browser, 'phone')
    process.stdout.write(`Customer services browser workflow passed. Screenshots: ${shots}\n`)
  } finally {
    await browser.close()
    await admin.stop()
  }
}

run().catch((error) => { process.stderr.write(`${error.stack || error}\n`); process.exitCode = 1 })
