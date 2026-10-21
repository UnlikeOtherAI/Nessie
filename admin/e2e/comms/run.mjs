#!/usr/bin/env node
// Real admin router and components against test-scoped HTTP boundaries.
// Every Comms mutation is intercepted; no mailbox or CRM account is touched.
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { assertAdvertisedCoverage } from '../../../packages/site-agent-browser/e2e/capabilities/assert-advertised-coverage.mjs'
import { inspectWithTransientRetry } from '../site-agent-clients/inspect.mjs'

import { assertCustomerPictures, createCommsFixtures } from './fixtures.mjs'
import { walkComposerLocales } from './composer-locales.mjs'
import { walkInboxLayout, walkIpadInboxLayout } from './inbox-layout.mjs'
import { walkMailboxSettingsDoorway } from './mailbox-settings-doorway.mjs'
import { walkPresence } from './presence.mjs'
import { walkClientCreation } from './client-creation.mjs'
import { walkClientImport } from './client-import.mjs'
import { walkPeopleList } from './people-list.mjs'
import { createCommsPage as createPage } from './page.mjs'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'

const shots = process.env.COMMS_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'comms-20260928', 'screenshots')
const assert = (value, message) => { if (!value) throw new Error(message) }

const shot = (page, name) => page.screenshot({ path: join(shots, `${name}.png`), fullPage: true })
const waitForSavedReplyRow = async (page, label, errors, consoleErrors) => {
  try {
    await page.getByRole('table').getByText('Launch update', { exact: true }).waitFor({ timeout: 12_000 })
  } catch (error) {
    const rendered = await page.evaluate(() => ({
      headings: [...document.querySelectorAll('h1,h2,h3')]
        .filter((element) => element.getBoundingClientRect().width > 0)
        .map((element) => element.innerText.trim()).filter(Boolean).slice(0, 20),
      visibleText: document.body.innerText.slice(0, 2_000),
    })).catch(() => ({ headings: [], visibleText: '<document unavailable>' }))
    console.error(`Saved replies ${label} diagnostic: ${JSON.stringify({ rendered,
      browserErrors: errors.slice(-20).map((entry) => entry.slice(0, 500)),
      consoleErrors: consoleErrors.slice(-20).map((entry) => entry.slice(0, 500)),
    })}`)
    throw error
  }
}
const installSiteAgentFixture = async (page) => {
  await page.addScriptTag({ type: 'module', url: '/e2e/site-agent-clients/bridge.ts' })
  await page.waitForFunction(() => window.__siteAgentClientsFixture)
}
const inspectSiteAgent = async (page) => {
  const installed = await page.evaluate(() => Boolean(window.__siteAgentClientsFixture)).catch(() => false)
  if (!installed) {
    await page.addScriptTag({ type: 'module', url: '/e2e/site-agent-clients/bridge.ts' })
    await page.waitForFunction(() => window.__siteAgentClientsFixture)
  }
  return inspectWithTransientRetry(() => page.evaluate(() => window.__siteAgentClientsFixture.inspectWithInventory()))
}
const assertSiteAgentCoverage = async (page, label, expected) => {
  await inspectSiteAgent(page)
  try {
    await page.waitForFunction((target) => {
      const controls = window.__siteAgentClientsFixture.coverageInventory().supported
      return target
        ? controls.some((control) => (!target.role || control.role === target.role)
          && control.name === target.name && (!target.operation || control.operations.includes(target.operation)))
        : controls.length > 0
    }, expected ?? null, { timeout: 25_000 })
  } catch (error) {
    // Report the live inventory at the failed gate too; the strict exact-name
    // check below must not hide whether the control was absent or differently named.
    const receipt = await inspectSiteAgent(page).catch((inspectionError) => ({
      snapshot: { status: 'unavailable', error: String(inspectionError) }, inventory: { supported: [] },
    }))
    const diagnostic = {
      label,
      expected,
      status: receipt.snapshot?.status,
      inspectionError: receipt.snapshot?.error,
      supported: receipt.inventory?.supported?.slice(0, 80).map(({ role, name, operations }) => ({
        role, name: String(name).slice(0, 160), operations,
      })),
      omittedSupported: Math.max(0, (receipt.inventory?.supported?.length ?? 0) - 80),
    }
    console.error(`WebMCP readiness diagnostic: ${JSON.stringify(diagnostic)}`)
    throw error
  }
  const { snapshot, inventory } = await inspectSiteAgent(page)
  let coverage
  try {
    coverage = await assertAdvertisedCoverage(page, snapshot, label, () => inventory)
  } catch (error) {
    // Keep a mismatch useful without dumping message bodies or editable values.
    // The synthetic route fixture makes visible accessible names safe evidence.
    const observed = snapshot.value?.controls ?? []
    const unmatched = inventory.supported.filter((candidate) => !observed.some((control) =>
      control.role === candidate.role && control.name === candidate.name))
    const diagnostic = { label, status: snapshot.status, error: snapshot.error,
      truncated: snapshot.value?.truncated, supportedCount: inventory.supported.length,
      unmatched: unmatched.slice(0, 30).map(({ role, name }) => ({ role, name: String(name).slice(0, 160) })),
      observed: observed.slice(0, 80).map(({ role, name }) => ({ role, name: String(name).slice(0, 160) })),
      omittedObserved: Math.max(0, observed.length - 80),
    }
    console.error(`WebMCP coverage diagnostic: ${JSON.stringify(diagnostic)}`)
    throw error
  }
  return { snapshot, coverage }
}
const siteAgentClick = async (page, name) => {
  const snapshot = (await assertSiteAgentCoverage(page, `before click ${name}`, { role: 'button', name })).snapshot
  const control = snapshot.value.controls.find((item) => item.role === 'button' && item.name === name)
  assert(control?.ref, `No live WebMCP ref for ${name}`)
  const result = await page.evaluate((ref) => window.__siteAgentClientsFixture.tools.execute('page_click', { ref }), control.ref)
  assert(result.status === 'dispatched', `WebMCP click failed for ${name}: ${JSON.stringify(result)}`)
}
const siteAgentFill = async (page, name, value) => {
  const snapshot = (await assertSiteAgentCoverage(page, `before fill ${name}`, { name, operation: 'fill' })).snapshot
  const control = snapshot.value.controls.find((item) => item.name === name && item.operations?.includes('fill'))
  assert(control?.ref, `No live WebMCP fill ref for ${name}`)
  const result = await page.evaluate(({ ref, value }) => window.__siteAgentClientsFixture.tools.execute('page_fill',
    { fields: [{ ref, value }] }), { ref: control.ref, value })
  assert(result.status === 'dispatched', `WebMCP fill failed for ${name}: ${JSON.stringify(result)}`)
}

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
    await installSiteAgentFixture(page)
    // A wide layout pins the Clients menu, so its root forwards to the Dashboard.
    await page.waitForURL((url) => url.pathname === '/comms/dashboard')
    try {
      await page.getByText('Casey Morgan').first().waitFor()
      await page.getByRole('heading', { name: 'Team members' }).waitFor()
      await page.getByRole('region', { name: 'Lifecycle', exact: true }).getByText('Lead', { exact: true }).waitFor()
      await shot(page, 'dashboard-desktop')
      await page.getByRole('navigation', { name: 'Clients' }).locator('a[href="/comms/inbox?view=all"]').click()
      await page.waitForURL((url) => url.pathname === '/comms/inbox')
      await page.getByText('Casey Morgan').first().waitFor()
    await assertSiteAgentCoverage(page, 'clients-inbox-list')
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
    // Mailboxes is a section of its own; its All row is the doorway to /mail.
    assert(await page.getByRole('navigation', { name: 'Clients' }).locator('a[href="/mail"]').count() > 0,
      'Mailboxes doorway is missing')
    await page.locator(`a[href^="/comms/conversations/${fixture.ids.conversation}"]`).first().click()
    await assertSiteAgentCoverage(page, 'clients-conversation-detail')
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
    await page.getByRole('tab', { name: 'Note', exact: true }).click()
    await page.getByRole('textbox', { name: 'Note', exact: true }).fill('Ask Maya for the launch date.')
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
    await page.getByText('Not linked').first().waitFor()
    assert(await page.getByRole('button', { name: 'Customer details' }).getAttribute('aria-pressed') === 'true',
      'Customer details does not show that its panel is open')
    await shot(page, 'customer-context-desktop')
    await assertCustomerPictures(page, fixture, shot)
    await page.getByRole('navigation', { name: 'Clients' }).locator('a[href="/comms/customers?view=people"]').click()
    await page.waitForURL('**/comms/customers?view=people')
    await page.getByRole('heading', { name: 'People' }).waitFor()
    // People is the CRM's people: HubSpot's Casey, whom nobody has written as yet.
    const people = page.getByRole('main').getByRole('table', { name: 'People', exact: true })
    await people.getByRole('link', { name: 'Casey Morgan' }).waitFor()
    assert(await people.getByRole('columnheader', { name: 'CRM', exact: true }).count() === 0,
      'People still has a CRM column')
    await shot(page, 'customers-desktop')
    const desktopMenu = page.getByRole('navigation', { name: 'Clients' })
    await desktopMenu.locator('a[href="/comms/inbox?view=all"]').click()
    await page.waitForURL((url) => url.pathname === '/comms/inbox')
    await page.getByText('Select a conversation').waitFor()
    // All owns selection; the Inbox heading only folds the section.
    await desktopMenu.locator('a[aria-current="page"][href="/comms/inbox?view=all"]').waitFor()
    assert(await desktopMenu.getByRole('button', { name: 'Inbox', exact: true })
      .getAttribute('aria-expanded') === 'true', 'The active Inbox section was folded')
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
    await addChannel.getByRole('button', { name: 'Choose mailbox' }).click()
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
    await page.getByLabel('Reads incoming mail as').selectOption(fixture.ids.user)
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
    await walkMailboxSettingsDoorway({ fixture, page, shot })
    assert(fixture.calls.some((call) => call.pathname.endsWith('/sync')),
      'The manual refresh doorway was not sent')
    await page.goto(`${adminUrl}/comms/crm-settings`, { waitUntil: 'domcontentloaded' })
    await page.getByText('HubSpot').first().waitFor()
    // The page saves as it changes: the one button left submits a HubSpot token whole.
    await page.getByRole('button', { name: 'Connect HubSpot', exact: true }).waitFor()
    assert(await page.getByRole('button', { name: 'Save', exact: true }).count() === 0,
      'Customer records still asks for Save')
    await shot(page, 'crm-settings-desktop')
    const crmSaves = () => fixture.calls.filter((call) => call.method === 'PUT'
      && call.pathname === `/api/comms/crm-authorities/${fixture.ids.team}`)
    const nessieRecords = page.getByRole('radio', { name: 'Nessie records' })
    // Choosing Nessie records saves at once. Every refusal used to surface only
    // as the generic "Something went wrong" toast; now the status line names it
    // and the choice draws back to what the team has.
    fixture.setCrmSaveRefusal({ status: 503, code: 'CRM_CONNECTOR_UNAVAILABLE', message: 'DeepCRM connector is not installed.' })
    await nessieRecords.click()
    await page.getByRole('alert').filter({ hasText: 'DeepCRM isn\'t set up on this Nessie instance yet' }).waitFor()
    assert(await page.getByText('Something went wrong').count() === 0,
      'A named CRM refusal was covered by the generic toast')
    await page.waitForFunction(() => document.querySelector('input[type="radio"][value="hubspot"]')?.checked === true)
    await shot(page, 'crm-settings-deepcrm-not-installed')
    // The refusal was deliberate; it is not a browser error.
    errors.splice(0, errors.length, ...errors.filter((line) => !line.includes('/api/comms/crm-authorities/')))
    fixture.setCrmSaveRefusal(null)
    await nessieRecords.click()
    await page.getByRole('status').filter({ hasText: 'Saved' }).waitFor()
    assert(await page.getByRole('button', { name: /Connect my account/ }).count() === 0,
      'DeepCRM still asks each person to connect an account')
    const saved = JSON.parse(crmSaves().at(-1).body)
    assert(saved.provider === 'deepcrm' && saved.objectType === 'person' && saved.displayNameAttribute === 'name'
      && !('emailAttribute' in saved), `DeepCRM save posted ${JSON.stringify(saved)}`)
    await shot(page, 'crm-settings-deepcrm-saved')
    // The field names wait under a fold nobody on the standard template opens,
    // and each saves when the person leaves it.
    await page.getByText('Record field names', { exact: true }).click()
    const objectType = page.getByRole('textbox', { name: 'Customer object type' })
    const displayName = page.getByRole('textbox', { name: 'Display name attribute' })
    assert(await objectType.inputValue() === 'person', 'DeepCRM object type is not prefilled from the standard template')
    assert(await displayName.inputValue() === 'name', 'DeepCRM display name attribute is not prefilled')
    const sent = crmSaves().length
    await objectType.fill('')
    await objectType.press('Tab')
    await page.getByText('Use the DeepCRM key').waitFor()
    assert(await objectType.getAttribute('aria-invalid') === 'true', 'The empty object type is not marked invalid')
    assert(crmSaves().length === sent, 'An empty DeepCRM mapping was posted instead of being caught on the page')
    await shot(page, 'crm-settings-deepcrm-empty-field')
    // A key the team's DeepCRM does not hold lands on its own field, in words.
    fixture.setCrmSaveRefusal({ status: 409, code: 'CRM_MAPPING_NOT_FOUND', message: 'DeepCRM has no "lead" object type.',
      details: { fields: ['objectType'] } })
    await objectType.fill('lead')
    await objectType.press('Enter')
    await page.getByText('This team\'s DeepCRM has no such object or attribute').waitFor()
    assert(await objectType.getAttribute('aria-invalid') === 'true', 'The unknown object type is not marked invalid')
    await shot(page, 'crm-settings-deepcrm-unknown-object')
    errors.splice(0, errors.length, ...errors.filter((line) => !line.includes('/api/comms/crm-authorities/')))
    fixture.setCrmSaveRefusal(null)
    await objectType.fill('person')
    await objectType.press('Tab')
    await page.getByRole('status').filter({ hasText: 'Saved' }).waitFor()
    assert(JSON.parse(crmSaves().at(-1).body).objectType === 'person', 'The corrected object type was not saved')
    // The wide layout's Back follows the navigation registry: on a cold link
    // the page's declared parent, Admin.
    await page.getByRole('button', { name: 'Back to Admin' }).click()
    await page.waitForURL((url) => url.pathname.startsWith('/admin'))
    await shot(page, 'crm-settings-back-desktop')
    await page.goto(`${adminUrl}/comms/crm-settings`, { waitUntil: 'domcontentloaded' })
    await page.getByText('HubSpot').first().waitFor()
    await nessieRecords.click()
    // Nessie records ride each person's UnlikeOtherAI sign-in: nothing to connect.
    await page.getByText(/there is nothing to connect/).first().waitFor()
    assert(await page.getByRole('button', { name: /Connect my account/ }).count() === 0,
      'DeepCRM still offers a per-person account connection')
    await shot(page, 'crm-settings-deepcrm-desktop')
    await page.goto(`${adminUrl}/comms/saved-replies`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { name: 'Saved replies' }).waitFor()
    await waitForSavedReplyRow(page, 'desktop', errors, consoleErrors)
    await assertSiteAgentCoverage(page, 'saved-replies-list')
    await shot(page, 'saved-replies-desktop')
    await siteAgentClick(page, 'New reply')
    await page.getByRole('dialog', { name: 'Save reply' }).waitFor()
    await assertSiteAgentCoverage(page, 'saved-reply-create-dialog')
    await shot(page, 'saved-reply-new-dialog-desktop')
    await siteAgentClick(page, 'Cancel')
    await siteAgentClick(page, 'Import')
    await page.getByRole('dialog', { name: 'Import source export' }).waitFor()
    await assertSiteAgentCoverage(page, 'saved-reply-import-dialog')
    await shot(page, 'saved-reply-import-dialog-desktop')
    await page.keyboard.press('Escape')
    // The page follows the shell's active team and offers no team select of
    // its own, so another team's replies are never on it.
    assert(await page.getByRole('combobox', { name: 'Team' }).count() === 0,
      'Saved replies grew a team select beside the shell\'s own')
    await page.goto(`${adminUrl}/comms/conversations/${fixture.ids.conversation}`, { waitUntil: 'domcontentloaded' })
    // At rest the composer is one line; its toolbar unfolds once it has focus.
    await assertSiteAgentCoverage(page, 'conversation-composer-rest')
    await page.getByRole('textbox', { name: 'Reply' }).click()
    await assertSiteAgentCoverage(page, 'conversation-composer-editing')
    await siteAgentClick(page, 'Saved replies')
    await assertSiteAgentCoverage(page, 'saved-reply-picker')
    // The picker button's accessible name includes its visible summary span.
    await siteAgentClick(page, 'Launch update A reviewed reply about launch dates.')
    await page.waitForFunction(() => document.querySelector('textarea[aria-label="Reply"]')?.value
      .includes('We will share the launch date when it is confirmed.'))
    assert((await page.getByRole('textbox', { name: 'Reply' }).inputValue())
      .includes('We will share the launch date when it is confirmed.'),
    'The selected published Knowledge reply did not enter the composer')
    await shot(page, 'saved-reply-in-composer-desktop')
    // Saving what was written as a reply of its own is the picker's last row.
    await siteAgentClick(page, 'Saved replies')
    await assertSiteAgentCoverage(page, 'saved-reply-picker-with-draft')
    const saveDraft = page.getByRole('button', { name: 'Save what you wrote as a reply…', exact: true })
    await page.getByText('Tip: type / while writing to search these', { exact: true }).waitFor()
    assert(await saveDraft.isEnabled(), 'Save what you wrote is unavailable for an editable reply draft')
    await shot(page, 'saved-replies-picker-desktop')
    await siteAgentClick(page, 'Save what you wrote as a reply…')
    await page.getByText('Review and edit the reply for this team').waitFor()
    await assertSiteAgentCoverage(page, 'save-as-reply-dialog')
    assert((await page.locator('#saved-reply-body').inputValue())
      .includes('We will share the launch date when it is confirmed.'),
    'The staff response was not offered for review')
    // Required FormField labels include their visible, accessible `*` marker.
    await siteAgentFill(page, 'Reply title *', 'Approved launch guidance')
    await siteAgentFill(page, 'Reply *', 'Share the launch date after confirmation.')
    await shot(page, 'save-as-reply-draft-desktop')
    assert(errors.length === 0, `Desktop browser errors: ${errors.join('\n')}`)
    assert(fixture.shell.unhandled.length === 0, `Unexpected shell requests: ${JSON.stringify(fixture.shell.unhandled)}`)
    await siteAgentClick(page, 'Save draft')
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
    await clientsMenu.locator('a[href="/comms/customers?view=people"]').waitFor()
    await clientsMenu.getByRole('link', { name: 'Dashboard' }).waitFor()
    assert(await phone.page.getByRole('button', { name: 'Open navigation' }).count() === 0,
      'The Clients root still hides its menu behind a drawer')
    await shot(phone.page, 'clients-menu-phone-320')
    await clientsMenu.locator('a[href="/comms/customers?view=people"]').click()
    await phone.page.waitForURL('**/comms/customers?view=people')
    await phone.page.getByRole('heading', { name: 'People' }).waitFor()
    await phone.page.getByRole('button', { name: 'Back to Clients' }).click()
    await phone.page.waitForURL((url) => url.pathname === '/comms')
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
    await waitForSavedReplyRow(phone.page, 'phone', errors, consoleErrors)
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
      await tablet.page.getByText('Not linked').first().waitFor()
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
      await tablet.page.locator('#admin-shell-main')
        .getByRole('button', { name: 'Back to Inbox', exact: true }).click()
      await tablet.page.waitForURL('**/comms/inbox?view=mine')
      await tablet.page.getByText('Casey Morgan').first().waitFor()
      await tablet.page.goto(`${adminUrl}/comms/conversations/${tabletFixture.ids.conversation}` +
        '?view=mine&state=needs_reply&ignored=private', { waitUntil: 'domcontentloaded' })
      await reply.waitFor()
      await tablet.page.locator('#admin-shell-main')
        .getByRole('button', { name: 'Back to Inbox', exact: true }).click()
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

    await walkIpadInboxLayout({ adminUrl, browser, createCommsFixtures, createPage, shots })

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
    await iosMenu.locator('a[href="/comms/inbox?view=all"]').waitFor()
    // The app injects its tab bar's height (49pt bar + 34pt home indicator);
    // the menu's last rows must end above it, not under the glass.
    await ios.page.addStyleTag({ content: ':root { --nessie-native-phone-tabbar-clearance: 83px; }' })
    // Businesses' Locations is the menu's last row.
    const lastRow = iosMenu.getByRole('link', { name: 'Locations', exact: true })
    await lastRow.scrollIntoViewIfNeeded()
    const rowBottom = (await lastRow.boundingBox()).y + (await lastRow.boundingBox()).height
    assert(rowBottom <= 844 - 83, `Locations ends at ${rowBottom}px, under the iPhone tab bar`)
    await shot(ios.page, 'clients-tab-iphone-app')
    await iosMenu.locator('a[href="/comms/inbox?view=all"]').click()
    await ios.page.waitForURL((url) => url.pathname === '/comms/inbox')
    await ios.page.getByText('Casey Morgan').first().waitFor()
    // The native bar's Back is what returns to the menu there.
    await ios.page.waitForFunction(() => {
      const message = window.__nessieScreenBars.findLast((bar) => bar.layerKey !== 'shell')
      return message?.bar?.leading?.kind === 'back' && message.bar.leading.label === 'Back to Clients'
    })
    await shot(ios.page, 'inbox-iphone-app')
    await ios.page.evaluate(() => window.__nessieScreenBarBack(
      window.__nessieScreenBars.findLast((bar) => bar.layerKey !== 'shell').layerKey))
    await ios.page.waitForURL((url) => url.pathname === '/comms')
    await iosMenu.locator('a[href="/comms/inbox?view=all"]').waitFor()
    await ios.context.close()

    await walkInboxLayout({ adminUrl, browser, createCommsFixtures, createPage, shots })
    await walkPresence({ adminUrl, browser, createCommsFixtures, createPage, shots })
    await walkComposerLocales({ adminUrl, browser, createCommsFixtures, createPage, shots })
    await walkPeopleList({ adminUrl, browser, createCommsFixtures, createPage, shots })
    await walkClientCreation({ adminUrl, browser, createCommsFixtures, createPage, shots })
    await walkClientImport({ adminUrl, browser, createCommsFixtures, createPage, shots })
    process.stdout.write(`Clients browser workflow passed. Screenshots: ${shots}\n`)
  } finally {
    await browser.close()
    await admin.stop()
  }
}

run().catch((error) => { process.stderr.write(`${error.stack || error}\n`); process.exitCode = 1 })
