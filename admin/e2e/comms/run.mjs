#!/usr/bin/env node
// Real admin router and components against test-scoped HTTP boundaries.
// Every Comms mutation is intercepted; no mailbox or CRM account is touched.
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

import { createCommsFixtures } from './fixtures.mjs'
import { walkComposerLocales } from './composer-locales.mjs'
import { walkInboxLayout } from './inbox-layout.mjs'
import { walkClientCreation } from './client-creation.mjs'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'

const shots = process.env.COMMS_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'comms-20260928', 'screenshots')
const assert = (value, message) => { if (!value) throw new Error(message) }

const createPage = async (browser, fixture, width, height, nativeTablet = false) => {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1,
    hasTouch: nativeTablet })
  if (nativeTablet) {
    await context.addInitScript(() => {
      window.__nessieNativeShell = { platform: 'android', formFactor: 'tablet' }
      window.ReactNativeWebView = { postMessage: () => {} }
    })
  }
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

/** Nothing may scroll the page itself: the conversation header stays above the timeline. */
const assertHeaderOnScreen = async (page, step) => {
  const scrolled = await page.evaluate(() => {
    const header = document.querySelector('.comms-reader-header')
    const shifted = []
    for (let node = header?.parentElement; node; node = node.parentElement) {
      if (node.scrollTop > 0) {
        shifted.push({ node: `${node.tagName}.${node.className}`, top: node.scrollTop,
          scroll: node.scrollHeight, client: node.clientHeight,
          children: [...node.children].map((child) => `${child.tagName}.${child.className.slice(0, 60)} `
            + `${Math.round(child.getBoundingClientRect().height)}`) })
      }
    }
    return { top: header?.getBoundingClientRect().top ?? -1, shifted }
  })
  assert(scrolled.top >= 0 && scrolled.shifted.length === 0,
    `${step}: the conversation header left the screen: ${JSON.stringify(scrolled)}`)
}

const run = async () => {
  await mkdir(shots, { recursive: true })
  const admin = await startAdmin()
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
  try {
    await warmAdmin(browser, '/comms')
    const fixture = createCommsFixtures()
    const { context, page } = await createPage(browser, fixture, 1440, 900)
    const errors = []
    const consoleErrors = []
    page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()) })
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('requestfailed', (request) => errors.push(`${request.url()}: ${request.failure()?.errorText}`))
    page.on('response', (response) => {
      if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`)
    })
    await page.goto(`${adminUrl}/comms`, { waitUntil: 'domcontentloaded' })
    // A wide layout pins the Clients menu, so its root forwards to the Dashboard.
    await page.waitForURL((url) => url.pathname === '/comms/dashboard')
    try {
      await page.getByText('Casey Morgan').first().waitFor()
      await page.getByRole('heading', { name: 'Team members' }).waitFor()
      await page.getByRole('region', { name: 'Lifecycle', exact: true }).getByText('Lead', { exact: true }).waitFor()
      await shot(page, 'dashboard-desktop')
      await page.getByRole('navigation', { name: 'Clients' }).getByRole('link', { name: /^Inbox/ }).click()
      await page.waitForURL((url) => url.pathname === '/comms/inbox')
      await page.getByText('Casey Morgan').first().waitFor()
    } catch (error) {
      process.stderr.write(`Initial Clients page: ${(await page.locator('body').innerText()).slice(0, 2_000)}\n`)
      process.stderr.write(`Page errors: ${errors.join('\n')}\n${consoleErrors.join('\n')}\n`)
      const moduleResponse = await fetch(`${adminUrl}/src/providers/ApiClientProvider.tsx`)
      process.stderr.write(`Vite module: ${(await moduleResponse.text()).slice(0, 2_000)}\n`)
      throw error
    }
    assert(await page.getByRole('navigation', { name: 'Clients' }).count() === 1,
      'Clients section menu label is missing')
    assert(await page.getByRole('link', { name: 'Clients', exact: true }).count() > 0,
      'Clients global doorway is missing')
    await shot(page, 'inbox-desktop')
    assert(await page.getByRole('link', { name: 'Mailboxes' }).count() > 0, 'Mailboxes doorway is missing')
    await page.locator(`a[href^="/comms/conversations/${fixture.ids.conversation}"]`).first().click()
    await page.getByRole('button', { name: 'Assignee: Unassigned' }).click()
    await page.getByRole('menuitem', { name: 'Assign to me' }).click()
    await page.getByRole('button', { name: 'Assignee: Alex Example' }).waitFor()
    await assertHeaderOnScreen(page, 'after claiming')
    await page.getByRole('button', { name: 'Earlier messages' }).click()
    await page.getByText('First contact on Friday.').waitFor()
    await assertHeaderOnScreen(page, 'after earlier messages')
    const latestCustomer = page.locator('.comms-message', { hasText: 'Please check' })
    await latestCustomer.hover()
    await latestCustomer.getByRole('button', { name: 'Message actions' }).click()
    await page.getByRole('menuitem', { name: 'No reply needed' }).click()
    await latestCustomer.getByText('No reply needed').waitFor()
    await latestCustomer.hover()
    await latestCustomer.getByRole('button', { name: 'Message actions' }).click()
    await page.getByRole('menuitem', { name: 'Needs a reply' }).click()
    await page.getByRole('button', { name: 'Resolve', exact: true }).waitFor()
    await assertHeaderOnScreen(page, 'after the disposition round trip')
    await page.getByRole('tab', { name: 'Internal note' }).click()
    await page.getByRole('textbox', { name: 'Internal note' }).fill('Ask Maya for the launch date.')
    await page.getByRole('button', { name: 'Add note' }).click()
    await page.getByText('Ask Maya for the launch date.').waitFor()
    await assertHeaderOnScreen(page, 'after the note')
    await page.getByRole('tab', { name: 'Reply' }).click()
    await page.getByRole('textbox', { name: 'Reply' }).fill('Thanks, Casey. We are checking the launch date.')
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await page.getByText('Reply sent.').waitFor()
    await assertHeaderOnScreen(page, 'after the reply')
    await shot(page, 'conversation-desktop')
    await page.getByRole('button', { name: 'Customer details' }).click()
    await page.getByText('Not linked to a CRM record').first().waitFor()
    assert(await page.getByRole('button', { name: 'Customer details' }).getAttribute('aria-pressed') === 'true',
      'Customer details does not show that its panel is open')
    await shot(page, 'customer-context-desktop')
    await page.getByRole('link', { name: 'Contacts', exact: true }).click()
    await page.waitForURL('**/comms/customers')
    await page.getByRole('heading', { name: 'Contacts' }).waitFor()
    await page.getByRole('link', { name: 'Casey Morgan' }).waitFor()
    await shot(page, 'customers-desktop')
    const desktopMenu = page.getByRole('navigation', { name: 'Clients' })
    await desktopMenu.getByRole('link', { name: /^Inbox/ }).click()
    await page.waitForURL((url) => url.pathname === '/comms/inbox')
    await page.getByText('Select a conversation').waitFor()
    // All is the current row and Inbox, the section it sits in, is its parent.
    await desktopMenu
      .locator('[data-menu-depth="1"] > a[aria-current="page"][href="/comms/inbox?view=all"]').waitFor()
    await desktopMenu.locator('[data-menu-state="ancestor"] > a[href="/comms/inbox?view=all"]').waitFor()
    assert(await desktopMenu.locator('a[href="/comms/customers"][aria-current]').count() === 0,
      'Contacts stayed current after Inbox')
    // Off the row, and past the sidebar's 120ms highlight fade, so the shot is the settled menu.
    await page.mouse.move(900, 600)
    await page.waitForTimeout(250)
    await shot(page, 'inbox-from-menu-desktop')
    await page.goto(`${adminUrl}/comms/accounts`, { waitUntil: 'domcontentloaded' })
    // A shared mailbox is added from the one Add channel doorway.
    await page.getByRole('button', { name: 'Add channel' }).click()
    const addChannel = page.getByRole('dialog', { name: 'Add a channel' })
    await addChannel.getByRole('button', { name: /Shared mailbox/ }).click()
    await addChannel.getByRole('combobox', { name: 'Mailbox' }).selectOption(fixture.ids.mailbox)
    await addChannel.getByRole('button', { name: 'Add mailbox' }).click()
    await addChannel.waitFor({ state: 'detached' })
    // Adding a mailbox opens its new channel.
    await page.waitForURL(`**/comms/accounts/${fixture.ids.mailbox}`)
    try {
      await page.getByRole('region', { name: 'Incoming mail' }).getByText('Waiting for first refresh').waitFor()
    } catch {
      throw new Error(`New mailbox health did not load: ${(await page.locator('body').innerText()).slice(0, 1200)}`)
    }
    await page.getByRole('button', { name: 'Sync now' }).click()
    await page.getByRole('region', { name: 'Incoming mail' }).getByText('Up to date').waitFor()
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
    fixture.setEnrolledHealth('catching_up')
    await page.reload()
    await page.getByRole('region', { name: 'Incoming mail' }).getByText('Catching up').waitFor()
    await shot(page, 'account-catching-up')
    fixture.setEnrolledHealth('monitor_needs_reauthorization')
    await page.reload()
    await page.getByRole('region', { name: 'Incoming mail' }).getByText('Inbox monitor needs attention').waitFor()
    await page.getByRole('button', { name: 'Sync now' }).click()
    await page.getByRole('region', { name: 'Incoming mail' }).getByText('Inbox monitor needs attention').waitFor()
    await shot(page, 'account-monitor-remedy')
    fixture.setEnrolledHealth('provider_needs_reauthorization')
    await page.reload()
    await page.getByRole('region', { name: 'Incoming mail' }).getByText('Mailbox needs reconnecting').waitFor()
    await shot(page, 'account-reconnect-remedy')
    await page.getByRole('button', { name: 'Open mailbox settings' }).click()
    await page.waitForURL(`**/admin/connections*#*${fixture.ids.mailbox}`)
    assert(fixture.calls.some((call) => call.pathname.endsWith('/sync')),
      'The manual refresh doorway was not sent')
    await page.goto(`${adminUrl}/comms/crm-settings`, { waitUntil: 'domcontentloaded' })
    await page.getByText('HubSpot').first().waitFor()
    await shot(page, 'crm-settings-desktop')
    // Choosing DeepCRM used to post empty mapping keys, and every refusal
    // surfaced only as the generic "Something went wrong" toast.
    await page.getByRole('radio', { name: 'DeepCRM' }).check()
    const objectType = page.getByRole('textbox', { name: 'Customer object type' })
    const displayName = page.getByRole('textbox', { name: 'Display name attribute' })
    assert(await objectType.inputValue() === 'person', 'DeepCRM object type is not prefilled from the standard template')
    assert(await displayName.inputValue() === 'name', 'DeepCRM display name attribute is not prefilled')
    const crmSaves = () => fixture.calls.filter((call) => call.method === 'PUT'
      && call.pathname === `/api/comms/crm-authorities/${fixture.ids.team}`)
    fixture.setCrmSaveRefusal({ status: 503, code: 'CRM_CONNECTOR_UNAVAILABLE', message: 'DeepCRM connector is not installed.' })
    await page.getByRole('button', { name: 'Save CRM choice' }).click()
    await page.getByRole('alert').filter({ hasText: 'DeepCRM isn\'t set up on this Nessie instance yet' }).waitFor()
    assert(await page.getByText('Something went wrong').count() === 0,
      'A named CRM refusal was covered by the generic toast')
    await shot(page, 'crm-settings-deepcrm-not-installed')
    // The refusal was deliberate; it is not a browser error.
    errors.splice(0, errors.length, ...errors.filter((line) => !line.includes('/api/comms/crm-authorities/')))
    await objectType.fill('')
    await page.getByRole('button', { name: 'Save CRM choice' }).click()
    await page.getByText('Use the DeepCRM key').waitFor()
    assert(await objectType.getAttribute('aria-invalid') === 'true', 'The empty object type is not marked invalid')
    assert(crmSaves().length === 1, 'An empty DeepCRM mapping was posted instead of being caught on the page')
    await shot(page, 'crm-settings-deepcrm-empty-field')
    // A key the team's DeepCRM does not hold lands on its own field, in words.
    fixture.setCrmSaveRefusal({ status: 409, code: 'CRM_MAPPING_NOT_FOUND', message: 'DeepCRM has no "lead" object type.',
      details: { fields: ['objectType'] } })
    await objectType.fill('lead')
    await page.getByRole('button', { name: 'Save CRM choice' }).click()
    await page.getByText('This team\'s DeepCRM has no such object or attribute').waitFor()
    assert(await objectType.getAttribute('aria-invalid') === 'true', 'The unknown object type is not marked invalid')
    await shot(page, 'crm-settings-deepcrm-unknown-object')
    errors.splice(0, errors.length, ...errors.filter((line) => !line.includes('/api/comms/crm-authorities/')))
    fixture.setCrmSaveRefusal(null)
    await objectType.fill('person')
    await page.getByRole('button', { name: 'Save CRM choice' }).click()
    await page.getByRole('status').filter({ hasText: 'DeepCRM is ready for this team.' }).waitFor()
    assert(await page.getByRole('button', { name: /Connect my account/ }).count() === 0,
      'DeepCRM still asks each person to connect an account')
    const saved = JSON.parse(crmSaves().at(-1).body)
    assert(saved.provider === 'deepcrm' && saved.objectType === 'person' && saved.displayNameAttribute === 'name'
      && !('emailAttribute' in saved), `DeepCRM save posted ${JSON.stringify(saved)}`)
    await shot(page, 'crm-settings-deepcrm-saved')
    // The wide layout's Back follows the navigation registry parent.
    await page.getByRole('button', { name: 'Back to Clients settings' }).click()
    await page.waitForURL('**/comms/accounts')
    await page.getByRole('heading', { level: 1, name: 'Channels' }).waitFor()
    await shot(page, 'crm-settings-back-desktop')
    await page.goto(`${adminUrl}/comms/crm-settings`, { waitUntil: 'domcontentloaded' })
    await page.getByText('HubSpot').first().waitFor()
    await page.getByRole('radio', { name: 'DeepCRM' }).check()
    // DeepCRM rides each person's UnlikeOtherAI sign-in: nothing to connect.
    await page.getByText('DeepCRM uses your UnlikeOtherAI sign-in, so there is nothing to connect.').waitFor()
    assert(await page.getByRole('button', { name: 'Save CRM choice' }).isVisible(),
      'DeepCRM team setup action is missing')
    assert(await page.getByRole('button', { name: /Connect my account/ }).count() === 0,
      'DeepCRM still offers a per-person account connection')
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
    // At rest the composer is one line; its toolbar unfolds once it has focus.
    await page.getByRole('textbox', { name: 'Reply' }).click()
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
    // The Clients tab's page is its menu, as Channels' and Projects' are.
    await phone.page.goto(`${adminUrl}/comms`, { waitUntil: 'domcontentloaded' })
    const clientsMenu = phone.page.getByRole('navigation', { name: 'Clients' })
    await clientsMenu.getByRole('link', { name: 'Contacts', exact: true }).waitFor()
    await clientsMenu.getByRole('link', { name: 'Dashboard' }).waitFor()
    assert(await phone.page.getByRole('button', { name: 'Open navigation' }).count() === 0,
      'The Clients root still hides its menu behind a drawer')
    await shot(phone.page, 'clients-menu-phone-320')
    await clientsMenu.getByRole('link', { name: 'Contacts', exact: true }).click()
    await phone.page.waitForURL('**/comms/customers')
    await phone.page.getByRole('heading', { name: 'Contacts' }).waitFor()
    await phone.page.getByRole('button', { name: 'Back to Clients' }).click()
    await phone.page.waitForURL((url) => url.pathname === '/comms')
    // Inbox and Contacts each have an All row; this is the Inbox's.
    await clientsMenu.locator('a[href="/comms/inbox?view=all"]', { hasText: /^All/ }).click()
    await phone.page.waitForURL((url) => url.pathname === '/comms/inbox')
    await phone.page.getByText('Casey Morgan').first().waitFor()
    await shot(phone.page, 'inbox-phone-320')
    // The shared header already reads "Inbox": the queue's row names only its view.
    const phoneQueueHeader = await phone.page.locator('.comms-queue-header').innerText()
    assert(!phoneQueueHeader.includes('Inbox') && phoneQueueHeader.includes('All'),
      `the phone queue repeats the screen title: ${JSON.stringify(phoneQueueHeader)}`)
    assert(await phone.page.getByRole('separator', { name: 'Resize the conversation list' }).count() === 0,
      'A full-width phone queue offers a column resize handle')
    await phone.page.locator(`a[href^="/comms/conversations/${phoneFixture.ids.conversation}"]`).first().click()
    await phone.page.getByRole('textbox', { name: 'Reply' }).fill('Phone draft stays with this conversation.')
    await shot(phone.page, 'conversation-phone-320')
    const overflow = await phone.page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
    assert(!overflow, '320px conversation overflows horizontally')
    await phone.page.getByRole('button', { name: 'Customer details' }).click()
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
    phoneFixture.setEndpointHealth('catching_up')
    await phone.page.goto(`${adminUrl}/comms/accounts`, { waitUntil: 'domcontentloaded' })
    await phone.page.locator(`a[href="/comms/accounts/${phoneFixture.ids.endpoint}"]`).click()
    await phone.page.getByRole('region', { name: 'Incoming mail' }).getByText('Catching up').waitFor()
    await shot(phone.page, 'account-catching-up-phone-320')
    assert(!await phone.page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),
      '320px channel health overflows horizontally')
    await phone.context.close()

    for (const width of [686, 800]) {
      const tabletFixture = createCommsFixtures()
      const tablet = await createPage(browser, tabletFixture, width, 1097, true)
      const tabletErrors = []
      tablet.page.on('pageerror', (error) => tabletErrors.push(String(error)))
      await tablet.page.goto(`${adminUrl}/comms/inbox?view=mine`, { waitUntil: 'domcontentloaded' })
      await tablet.page.getByText('Casey Morgan').first().waitFor()
      assert(await tablet.page.getByText('Select a conversation').count() === 0,
        `${width}px tablet leaves a clipped empty reader beside the queue`)
      await shot(tablet.page, `inbox-android-tablet-${width}`)
      await tablet.page.locator(`a[href^="/comms/conversations/${tabletFixture.ids.conversation}"]`).first().click()
      const reply = tablet.page.getByRole('textbox', { name: 'Reply' })
      await reply.fill(`Tablet ${width} draft stays with this conversation.`)
      const readerWidth = await reply.evaluate((element) => element.closest('section')?.getBoundingClientRect().width ?? 0)
      assert(readerWidth >= 400, `${width}px tablet reader is only ${readerWidth}px wide`)
      await tablet.page.waitForFunction(() => {
        const form = document.querySelector('.admin-compose')
        const bar = form?.querySelector('.admin-compose-bar')
        return form?.getAttribute('data-expanded') === 'true' &&
          (bar?.getBoundingClientRect().height ?? 0) >= 40
      })
      const composerBounds = await reply.evaluate((element) => {
        const form = element.closest('form')
        const send = form?.querySelector('.admin-compose-send-slot')
        const button = form?.querySelector('.comms-compose-send')
        return { editorBottom: element.getBoundingClientRect().bottom,
          sendTop: send?.getBoundingClientRect().top ?? 0,
          buttonWidth: button?.clientWidth ?? 0, buttonContentWidth: button?.scrollWidth ?? 0 }
      })
      // The opened card shortens the timeline from below; its last message stays in view.
      const lastMessageShown = () => {
        const last = [...document.querySelectorAll('.comms-message')].at(-1)
        const feed = last?.closest('.overflow-y-auto')
        return Boolean(last && feed && last.getBoundingClientRect().bottom <= feed.getBoundingClientRect().bottom + 1)
      }
      await tablet.page.waitForFunction(lastMessageShown, null, { timeout: 5_000 }).catch(() => {
        throw new Error(`${width}px tablet reply card hides the last message`)
      })
      assert(composerBounds.editorBottom <= composerBounds.sendTop + 8 &&
        composerBounds.buttonContentWidth <= composerBounds.buttonWidth,
        `${width}px tablet draft overlaps Send: ${JSON.stringify(composerBounds)}`)
      await shot(tablet.page, `conversation-android-tablet-${width}`)
      await tablet.page.getByRole('button', { name: 'Customer details' }).click()
      await tablet.page.getByText('Not linked to a CRM record').first().waitFor()
      await shot(tablet.page, `customer-context-android-tablet-${width}`)
      if (width === 686) {
        // A direct nested route starts with no prior measurement. Widening while
        // it is open must restore columns only when context also fits.
        await tablet.page.setViewportSize({ width: 1280, height: 1097 })
        await tablet.page.getByRole('button', { name: 'Conversation' }).waitFor()
        assert(await reply.count() === 0,
          '1280px tablet context overlays a visible reader instead of taking a nested screen')
        await shot(tablet.page, 'customer-context-android-tablet-1280')
        await tablet.page.setViewportSize({ width: 1700, height: 1097 })
        await reply.waitFor()
        const columnBounds = await tablet.page.evaluate(() => {
          const reader = document.querySelector('textarea[aria-label="Reply"]')?.closest('section')
          const context = Array.from(document.querySelectorAll('aside')).at(-1)
          if (!reader || !context) return null
          const readerBox = reader.getBoundingClientRect()
          const contextBox = context.getBoundingClientRect()
          return { readerWidth: readerBox.width, readerRight: readerBox.right, contextLeft: contextBox.left }
        })
        assert(columnBounds && columnBounds.readerWidth >= 448 &&
          columnBounds.readerRight <= columnBounds.contextLeft,
        `1700px tablet inline context overlaps reader: ${JSON.stringify(columnBounds)}`)
        await shot(tablet.page, 'customer-context-android-tablet-1700')
        await tablet.page.setViewportSize({ width, height: 1097 })
        await tablet.page.getByRole('button', { name: 'Conversation' }).waitFor()
      }
      await tablet.page.getByRole('button', { name: 'Conversation' }).click()
      await reply.waitFor()
      assert(await reply.inputValue() === `Tablet ${width} draft stays with this conversation.`,
        `${width}px tablet lost its reply draft after customer details`)
      await tablet.page.getByRole('button', { name: 'Inbox', exact: true }).click()
      await tablet.page.waitForURL('**/comms/inbox?view=mine')
      await tablet.page.getByText('Casey Morgan').first().waitFor()
      await tablet.page.goto(`${adminUrl}/comms/conversations/${tabletFixture.ids.conversation}` +
        '?view=mine&state=needs_reply&ignored=private', { waitUntil: 'domcontentloaded' })
      await reply.waitFor()
      await tablet.page.getByRole('button', { name: 'Inbox', exact: true }).click()
      await tablet.page.waitForURL('**/comms/inbox?view=mine&state=needs_reply')
      if (width === 686) {
        await tablet.page.goto(`${adminUrl}/comms/conversations/${tabletFixture.ids.conversation}` +
          '/client?view=mine', { waitUntil: 'domcontentloaded' })
        await tablet.page.getByRole('button', { name: 'Conversation' }).waitFor()
        await tablet.page.setViewportSize({ width: 1700, height: 1097 })
        await reply.waitFor()
        await tablet.page.setViewportSize({ width, height: 1097 })
        await tablet.page.getByRole('button', { name: 'Conversation' }).click()
        await tablet.page.waitForURL(`**/comms/conversations/${tabletFixture.ids.conversation}?view=mine`)
      }
      assert(tabletErrors.length === 0, `${width}px tablet browser errors: ${tabletErrors.join('\n')}`)
      await tablet.context.close()
    }

    // An iPad in Safari, landscape: the queue is a drag-resizable column,
    // wider than the old fixed 260px, and every ordinary Clients menu row and
    // every conversation row carries its icon. A title row (Dashboard, Settings:
    // `tone: 'title'`) is an uppercase heading with no mark by design — see
    // docs/standards/design-system.md → "One sidebar menu". The component sets
    // that tone on the row's own wrapper, never on a list around it.
    const ipadFixture = createCommsFixtures()
    const ipad = await createPage(browser, ipadFixture, 1180, 820)
    const ipadErrors = []
    ipad.page.on('pageerror', (error) => ipadErrors.push(String(error)))
    await ipad.page.goto(`${adminUrl}/comms/inbox`, { waitUntil: 'domcontentloaded' })
    await ipad.page.getByText('Casey Morgan').first().waitFor()
    const menuRows = await ipad.page.getByRole('navigation', { name: 'Clients' }).locator('a').evaluateAll(
      (links) => links.map((link) => ({
        label: link.textContent?.trim(),
        title: link.closest('[data-menu-item="row"]')?.getAttribute('data-tone') === 'title',
        icon: Boolean(link.querySelector('svg')),
      })))
    const iconRows = menuRows.filter((row) => !row.title)
    const bareRows = iconRows.filter((row) => !row.icon)
    assert(iconRows.length >= 9 && bareRows.length === 0,
      `Clients menu rows without an icon (${iconRows.length} ordinary of ${menuRows.length}): ${JSON.stringify(bareRows)}`)
    // The customer tile is one svg; the conversation's channel mark is the other.
    const rowIcons = await ipad.page.locator('a[href^="/comms/conversations/"]').evaluateAll(
      (rows) => rows.map((row) => row.querySelectorAll('svg').length))
    assert(rowIcons.length > 0 && rowIcons.every((count) => count >= 2),
      `Inbox rows without a channel mark: ${JSON.stringify(rowIcons)}`)
    const queue = ipad.page.getByRole('separator', { name: 'Resize the conversation list' })
    const queueWidth = () => queue.evaluate((element) => element.parentElement?.getBoundingClientRect().width ?? 0)
    const firstWidth = await queueWidth()
    assert(firstWidth >= 330, `iPad queue opens only ${firstWidth}px wide`)
    await shot(ipad.page, 'inbox-ipad-1180')
    const handle = await queue.boundingBox()
    await ipad.page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
    await ipad.page.mouse.down()
    await ipad.page.mouse.move(handle.x + handle.width / 2 + 60, handle.y + handle.height / 2, { steps: 6 })
    await ipad.page.mouse.up()
    const widened = await queueWidth()
    assert(widened >= firstWidth + 50, `Dragging the queue edge moved it from ${firstWidth}px to ${widened}px`)
    const readerWidth = await ipad.page.getByText('Select a conversation').evaluate(
      (element) => element.getBoundingClientRect().width)
    assert(readerWidth >= 448, `A widened queue left the reader ${readerWidth}px`)
    await shot(ipad.page, 'inbox-ipad-1180-widened')
    await ipad.page.reload({ waitUntil: 'domcontentloaded' })
    await ipad.page.getByText('Casey Morgan').first().waitFor()
    const restored = await queueWidth()
    assert(Math.abs(restored - widened) <= 1, `The queue came back ${restored}px after being set to ${widened}px`)
    await ipad.page.keyboard.press('Tab')
    await queue.focus()
    await ipad.page.keyboard.press('Home')
    assert(Math.round(await queueWidth()) === 260, 'Home does not narrow the queue to its minimum')
    assert(ipadErrors.length === 0, `iPad browser errors: ${ipadErrors.join('\n')}`)
    await ipad.context.close()

    // The iPhone app draws its own bar and no web header, so a menu behind the
    // header's drawer doorway could never open there: the tab lands on it.
    const iosFixture = createCommsFixtures()
    const ios = await createPage(browser, iosFixture, 390, 844)
    await ios.context.addInitScript(() => {
      window.__nessieScreenBars = []
      window.__nessieNativeShell = { formFactor: 'phone', platform: 'ios' }
      window.ReactNativeWebView = {
        postMessage: (raw) => {
          try {
            const message = JSON.parse(raw)
            if (message.type === 'nessie:screen-bar') window.__nessieScreenBars.push(message)
          } catch { /* not a bar message */ }
        },
      }
    })
    await ios.page.goto(`${adminUrl}/comms`, { waitUntil: 'domcontentloaded' })
    const iosMenu = ios.page.getByRole('navigation', { name: 'Clients' })
    await iosMenu.getByRole('link', { name: /^Inbox/ }).waitFor()
    // The app injects its tab bar's height (49pt bar + 34pt home indicator);
    // the menu's last rows must end above it, not under the glass.
    await ios.page.addStyleTag({ content: ':root { --nessie-native-phone-tabbar-clearance: 83px; }' })
    const customerRecords = iosMenu.getByRole('link', { name: 'Customer records' })
    await customerRecords.scrollIntoViewIfNeeded()
    const rowBottom = (await customerRecords.boundingBox()).y + (await customerRecords.boundingBox()).height
    assert(rowBottom <= 844 - 83, `Customer records ends at ${rowBottom}px, under the iPhone tab bar`)
    await shot(ios.page, 'clients-tab-iphone-app')
    await iosMenu.getByRole('link', { name: /^Inbox/ }).click()
    await ios.page.waitForURL((url) => url.pathname === '/comms/inbox')
    await ios.page.getByText('Casey Morgan').first().waitFor()
    // The native bar's Back is what returns to the menu there.
    await ios.page.waitForFunction(() => window.__nessieScreenBars
      .some((message) => message.bar?.leading?.kind === 'back'
        && message.bar.leading.label === 'Back to Clients'))
    await shot(ios.page, 'inbox-iphone-app')
    await ios.page.evaluate(() => {
      const message = window.__nessieScreenBars.findLast((item) => item.bar?.leading?.label === 'Back to Clients')
      window.__nessieScreenBarBack(message.layerKey)
    })
    await ios.page.waitForURL((url) => url.pathname === '/comms')
    await iosMenu.getByRole('link', { name: /^Inbox/ }).waitFor()
    await ios.context.close()

    await walkInboxLayout({ adminUrl, browser, createCommsFixtures, createPage, shots })
    await walkComposerLocales({ adminUrl, browser, createCommsFixtures, createPage, shots })
    await walkClientCreation({ adminUrl, browser, createCommsFixtures, createPage, shots })
    process.stdout.write(`Clients browser workflow passed. Screenshots: ${shots}\n`)
  } finally {
    await browser.close()
    await admin.stop()
  }
}

run().catch((error) => { process.stderr.write(`${error.stack || error}\n`); process.exitCode = 1 })
