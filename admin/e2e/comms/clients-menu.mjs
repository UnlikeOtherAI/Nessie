// Real Clients menu and shared creation dialog, with test-scoped API responses.
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { createCommsPage } from './browser-context.mjs'
import { createCommsFixtures } from './fixtures.mjs'
import { verifyMailboxOrder } from './mailbox-order.mjs'

const shots = process.env.COMMS_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'clients-menu', 'screenshots')
const assert = (value, message) => { if (!value) throw new Error(message) }

await mkdir(shots, { recursive: true })
const admin = await startAdmin()
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
try {
  await warmAdmin(browser, '/comms')
  for (const [width, height] of [[320, 844], [390, 844], [820, 1180], [1280, 800]]) {
    const { context, page } = await createCommsPage(browser, createCommsFixtures(), width, height, false, width <= 390)
    const listId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbee'
    await context.route('**/api/v1/comms/contact-lists', (route) => route.fulfill({
      contentType: 'application/json', body: JSON.stringify({ data: { lists: [{
        id: listId, name: 'Spring newsletter', count: 1, createdAt: '2026-10-13T10:00:00Z',
      }] } }),
    }))
    const errors = []
    const diagnostics = []
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('console', (message) => {
      if (message.type() === 'error') diagnostics.push(message.text())
    })
    page.on('requestfailed', (request) => diagnostics.push(`${request.url()}: ${request.failure()?.errorText}`))
    page.on('response', (response) => {
      if (response.status() >= 500) diagnostics.push(`${response.status()} ${response.url()}`)
    })
    try {
      await page.goto(`${adminUrl}/comms`, { waitUntil: 'domcontentloaded' })
      const menu = page.getByRole('navigation', { name: 'Clients', exact: true })
      const inbox = menu.getByRole('button', { name: 'Inbox', exact: true })
      const contacts = menu.getByRole('button', { name: 'Contacts', exact: true })
      const inboxMine = menu.locator('a[href="/comms/inbox?view=mine"]')
      // People is Contacts' one list of people: All and Records are gone, and it carries no count.
      const people = menu.locator('a[href="/comms/customers?view=people"]')
      await inboxMine.waitFor()
      await people.waitFor()
      assert(await people.innerText() === 'People', `People carries more than its name: ${await people.innerText()}`)
      for (const gone of ['all', 'records']) {
        assert(await menu.locator(`a[href="/comms/customers?view=${gone}"]`).count() === 0, `view=${gone} is still a menu row`)
      }
      // Nobody waits to be put in the CRM, so there is no row saying so.
      assert(await menu.locator('a[href="/comms/customers?view=unlinked"]').count() === 0,
        'Not in your CRM yet stands at zero')
      const list = menu.getByRole('link', { name: /Spring newsletter/ })
      await list.waitFor()
      assert(await list.getAttribute('href') === `/comms/customers?view=people&list=${listId}`,
        'The contact list lost its owning destination')
      assert(await menu.getByRole('link', { name: /^Inbox/ }).count() === 0, 'Inbox is still a destination')
      assert(await menu.getByRole('link', { name: 'Contacts', exact: true }).count() === 0,
        'Contacts is still a destination')
      const headerStyle = await menu.locator('.sidebar-menu-header').evaluateAll((headers) => headers.map((header) => ({
        chevrons: header.querySelectorAll('.sidebar-menu-chevron').length,
        uppercase: getComputedStyle(header.querySelector('[data-menu-part="label"]')).textTransform,
      })))
      // Outbox, Inbox, Newsletter, Outreach, Contacts, Businesses and Mailboxes.
      assert(headerStyle.length === 7 && headerStyle.every((header) => header.chevrons === 1
        && header.uppercase === 'uppercase'), `Section headers do not match Channels: ${JSON.stringify(headerStyle)}`)
      const dashboard = menu.getByRole('link', { name: 'Dashboard', exact: true })
      for (const destination of [dashboard]) {
        assert(await destination.evaluate((node) => getComputedStyle(node).textTransform) === 'none',
          'A standalone destination is styled as a section heading')
      }
      const inboxLifecycle = menu.getByRole('button', { name: 'LIFECYCLE', exact: true })
      await inboxLifecycle.waitFor()
      assert(await inboxLifecycle.count() === 1,
        'Inbox must own the only Lifecycle subsection')
      const lifecycle = menu.getByRole('button', { name: /^(Show|Hide) lifecycle stages$/ })
      assert(await lifecycle.getAttribute('aria-expanded') === 'false', 'People\'s stages must start collapsed')
      const accounts = menu.getByRole('button', { name: 'ACCOUNTS', exact: true })
      const lead = menu.locator('a[href^="/comms/customers"][href*="stage=lead"]')
      assert(await lead.count() === 0, 'People\'s stages are visible before expanding')
      const chevronPosition = await lifecycle.evaluate((button) => {
        const row = button.closest('[data-menu-item="row"]')
        return button.getBoundingClientRect().left > row.querySelector('[data-menu-part="label"]').getBoundingClientRect().right
      })
      assert(chevronPosition, 'People\'s disclosure is not at the right of its row')
      await lifecycle.click()
      await lead.waitFor()
      assert((await lead.getAttribute('href')).startsWith('/comms/customers?view=people&stage=lead'),
        'A stage does not open People in that stage')
      assert(await lead.locator('[data-stage-tone="info"]').count() === 1, 'Lifecycle stage has no coloured icon')
      const inboxLead = menu.locator('a[href="/comms/inbox?view=all&stage=lead"]')
      await inboxLead.waitFor()
      assert(await inboxLead.locator('[data-stage-tone="info"]').count() === 1,
        'An Inbox stage queue is not drawn in its stage tone')
      const accountNews = menu.getByRole('link', { name: /Support.*New conversations needing attention: 2/ })
      await accountNews.waitFor()
      assert(await accounts.getAttribute('aria-expanded') === 'true', 'Accounts does not start open')
      assert(await inboxLifecycle.getAttribute('aria-expanded') === 'true', 'Inbox Lifecycle does not start open')
      await accounts.click()
      await accountNews.waitFor({ state: 'detached' })
      assert(await inboxLifecycle.getAttribute('aria-expanded') === 'true', 'Accounts folded Lifecycle')
      await page.reload({ waitUntil: 'domcontentloaded' })
      await accounts.waitFor()
      assert(await accounts.getAttribute('aria-expanded') === 'false', 'Reload reopened Accounts')
      assert(await inboxLifecycle.getAttribute('aria-expanded') === 'true', 'Reload changed independent Lifecycle')
      await inboxLifecycle.click()
      await inboxLead.waitFor({ state: 'detached' })
      await page.reload({ waitUntil: 'domcontentloaded' })
      assert(await accounts.getAttribute('aria-expanded') === 'false', 'Lifecycle changed Accounts')
      assert(await inboxLifecycle.getAttribute('aria-expanded') === 'false', 'Reload reopened Inbox Lifecycle')
      await accounts.click()
      await accountNews.waitFor()
      await inboxLifecycle.click()
      await inboxLead.waitFor()
      const indentation = await inboxLifecycle.evaluate((fold) => {
        const chevron = fold.querySelector('.sidebar-menu-chevron').getBoundingClientRect()
        const guide = fold.parentElement.querySelector('.sidebar-menu-children')
        const stage = guide.querySelector('.clients-lifecycle-icon').getBoundingClientRect()
        const stageLabel = guide.querySelector('[data-menu-part="label"]').getBoundingClientRect()
        const foldLabel = fold.querySelector('[data-menu-part="label"]').getBoundingClientRect()
        return {
          chevronCentre: chevron.left + chevron.width / 2,
          guideLeft: guide.getBoundingClientRect().left,
          guideBorder: getComputedStyle(guide).borderLeftWidth,
          iconLeft: stage.left,
          labelLeft: stageLabel.left,
          foldLabelLeft: foldLabel.left,
        }
      })
      assert(Math.abs(indentation.guideLeft - indentation.chevronCentre - 1) < 1,
        `Lifecycle guide is not beneath its chevron: ${JSON.stringify(indentation)}`)
      assert(indentation.guideBorder === '1px', 'Lifecycle guide is missing')
      assert(indentation.iconLeft > indentation.chevronCentre && indentation.labelLeft > indentation.foldLabelLeft,
        'Lifecycle stages are not indented under their category')
      const colours = await menu.locator('.clients-lifecycle-icon').evaluateAll((icons) =>
        icons.map((icon) => getComputedStyle(icon).color))
      assert(colours.length === 4 && new Set(colours).size === 2,
        `Lead and Customer are not one colour each in both lists: ${JSON.stringify(colours)}`)
      // At zero there is no Merge suggestions row: the menu lists news, not furniture
      // (dashboard.md §3 As built, 2026-10-10). Locations hangs under Businesses, its own section.
      assert(await menu.getByRole('link', { name: /Merge suggestions/ }).count() === 0,
        'An empty suggestions feed still has a menu row')
      const businesses = menu.getByRole('button', { name: 'Businesses', exact: true })
      assert(await businesses.getAttribute('aria-expanded') === 'true', 'Businesses does not start open')
      const order = await menu.locator('[data-menu-item="row"]').evaluateAll((rows) =>
        rows.map((row) => row.dataset.menuLabel))
      assert(order.at(-2) === 'Locations' && order.at(-3) === 'All' && order.at(-1) === 'All',
        'Mailboxes should end with its overview after Businesses')
      const accountsId = await accounts.getAttribute('aria-controls')
      const mailboxLabels = await menu.locator(`#${accountsId} [data-sidebar-reorder-id] [data-menu-item="row"]`)
        .evaluateAll((rows) => rows.map((row) => row.querySelector('[data-menu-part="label"] > :first-child').textContent))
      assert(JSON.stringify(mailboxLabels) === JSON.stringify(['Alex work', 'Finance inbox', 'Operations inbox']),
        `Inbox accounts did not list the connected mailboxes: ${JSON.stringify(mailboxLabels)}`)
      assert(await menu.getByRole('button', { name: 'Mailboxes', exact: true }).getAttribute('aria-expanded') === 'true',
        'Mailboxes does not start open')
      assert(await menu.locator('a[href="/mail/gmail/gmail-1"] [data-mail-provider="gmail"]').count() === 1,
        'A Gmail mailbox has no Gmail mark')
      await menu.getByRole('button', { name: 'Connect a mailbox', exact: true }).click()
      const connect = page.getByRole('dialog', { name: 'Connect a mailbox', exact: true })
      await connect.waitFor()
      await page.keyboard.press('Escape')
      await connect.waitFor({ state: 'detached' })
      await verifyMailboxOrder({ context, page, menu, shots, width })
      const mailboxSection = menu.getByRole('button', { name: 'Mailboxes', exact: true })
      await mailboxSection.click()
      const emptyMail = (route) => route.fulfill({
        contentType: 'application/json', body: JSON.stringify({ data: [] }),
      })
      await context.route('**/api/v1/comms/mail/accounts', emptyMail)
      await page.reload({ waitUntil: 'domcontentloaded' })
      const firstMailbox = menu.getByRole('button', { name: 'Connect your first mailbox', exact: true })
      await firstMailbox.click()
      await connect.waitFor()
      await page.keyboard.press('Escape')
      await connect.waitFor({ state: 'detached' })
      assert(await firstMailbox.isVisible(), 'Dismissing setup hid the first mailbox action')
      await context.unroute('**/api/v1/comms/mail/accounts', emptyMail)
      await page.reload({ waitUntil: 'domcontentloaded' })
      assert(await mailboxSection.getAttribute('aria-expanded') === 'false', 'Setup changed the saved section state')
      await mailboxSection.click()
      await menu.getByRole('button', { name: 'Connect a mailbox', exact: true }).waitFor()
      for (const name of ['Channels', 'Saved replies', 'Customer records']) {
        assert(await menu.getByRole('link', { name, exact: true }).count() === 0, `${name} still appears in Clients`)
      }
      await lifecycle.click()
      await lead.waitFor({ state: 'detached' })
      await page.reload({ waitUntil: 'domcontentloaded' })
      await lifecycle.waitFor()
      assert(await lifecycle.getAttribute('aria-expanded') === 'false', 'Reload reopened People\'s stages')
      await lifecycle.click()
      await lead.waitFor()
      await page.reload({ waitUntil: 'domcontentloaded' })
      await lead.waitFor()
      assert(await lifecycle.getAttribute('aria-expanded') === 'true', 'Reload closed People\'s stages')
      await page.mouse.move(width - 30, height - 30)
      await page.screenshot({ path: join(shots, `clients-menu-${width}.png`), fullPage: true })

      const before = page.url()
      await inbox.click()
      await inboxMine.waitFor({ state: 'detached' })
      assert(page.url() === before, 'Folding Inbox navigated')
      assert(await contacts.getAttribute('aria-expanded') === 'true', 'Folding Inbox closed Contacts')
      await page.reload({ waitUntil: 'domcontentloaded' })
      await inbox.waitFor()
      assert(await inbox.getAttribute('aria-expanded') === 'false', 'Reload reopened Inbox')
      await inbox.click()
      await inboxMine.waitFor()

      await contacts.focus()
      await page.keyboard.press('Enter')
      await people.waitFor({ state: 'detached' })
      assert(page.url() === before, 'Folding Contacts navigated')
      assert(await inbox.getAttribute('aria-expanded') === 'true', 'Folding Contacts closed Inbox')
      await page.reload({ waitUntil: 'domcontentloaded' })
      await contacts.waitFor()
      assert(await contacts.getAttribute('aria-expanded') === 'false', 'Reload reopened Contacts')
      await menu.getByRole('button', { name: 'Add to Contacts', exact: true }).click()
      await page.getByRole('menuitem', { name: 'New list', exact: true }).waitFor()
      await page.getByRole('menuitem', { name: 'Add contacts', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: 'Add contacts', exact: true })
      await dialog.waitFor()
      await dialog.getByLabel(/^Name\s*\*?$/).waitFor()
      assert(await dialog.getByRole('combobox', { name: /team/i }).count() === 0,
        'Creation asks for a team already selected in the shell')
      assert(page.url() === before, 'The Contacts plus left the current screen')
      await page.screenshot({ path: join(shots, `clients-menu-add-${width}.png`), fullPage: true })
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'detached' })
      assert(page.url() === before, 'Dismissing creation left the current screen')
      assert(await contacts.getAttribute('aria-expanded') === 'false', 'Creation reopened a collapsed Contacts section')
      await contacts.click()
      await people.waitFor()

      await list.click()
      await page.waitForURL((url) => url.searchParams.get('list') === listId)
      await page.getByRole('heading', { name: 'Spring newsletter', exact: true }).waitFor()
      if (width >= 768) assert(await list.getAttribute('aria-current') === 'page', 'The open list is not selected')
      await page.screenshot({ path: join(shots, `clients-list-${width}.png`), fullPage: true })
      await page.goto(`${adminUrl}/comms`, { waitUntil: 'domcontentloaded' })
      await menu.waitFor()

      for (const [destination, path] of [[dashboard, '/comms/dashboard']]) {
        const origin = page.url()
        await destination.click()
        await page.waitForURL((url) => url.pathname === path)
        if (page.url() !== origin) {
          await page.goBack()
          await menu.waitFor()
        }
      }
      // A populated feed remains a Clients destination and opens its own review list; so
      // does anyone not in the CRM yet, counted, between People and the lists.
      await context.route('**/api/v1/comms/contacts/counts*', (route) => route.fulfill({
        contentType: 'application/json', body: JSON.stringify({ data: { all: 1, unlinked: 3, suggestions: 2 } }),
      }))
      await page.reload({ waitUntil: 'domcontentloaded' })
      const unlinked = menu.locator('a[href="/comms/customers?view=unlinked"]')
      await unlinked.getByText('3', { exact: true }).waitFor()
      const contactRows = await menu.locator('[data-menu-item="row"]').evaluateAll((rows) => rows.map((row) => row.querySelector('[data-menu-part="label"] > :first-child').textContent))
      // After People and the stages folded under it, before the team's lists.
      const waitingAt = contactRows.indexOf('Not in your CRM yet')
      assert(waitingAt > contactRows.indexOf('People') && waitingAt < contactRows.indexOf('Spring newsletter'),
        `Not in your CRM yet is not under People: ${JSON.stringify(contactRows)}`)
      await page.screenshot({ path: join(shots, `clients-menu-unlinked-${width}.png`), fullPage: true })
      const suggestions = menu.getByRole('link', { name: /Merge suggestions/ })
      await suggestions.waitFor()
      await suggestions.click()
      await page.waitForURL((url) => url.searchParams.get('view') === 'suggestions')
      if (width < 768) await page.goto(`${adminUrl}/comms`, { waitUntil: 'domcontentloaded' })
      await menu.waitFor()
      if (width === 390 || width === 1280) {
        let toReview = 0
        await context.route('**/api/v1/comms/outbox/summary*', (route) => route.fulfill({
          contentType: 'application/json', body: JSON.stringify({ data: { lifecycleReady: false, requests: [],
            counts: { scheduled: 0, sent: 0, skipped: 0, to_review: toReview, with_agent: 0 } } }),
        }))
        await Promise.all([
          page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/comms/outbox/summary'),
          page.reload({ waitUntil: 'domcontentloaded' }),
        ])
        await inboxMine.waitFor()
        await inboxLifecycle.waitFor({ state: 'detached' })
        toReview = 1
        await page.reload({ waitUntil: 'domcontentloaded' })
        const unsent = menu.getByRole('link', { name: /Not sent yet/ })
        await unsent.waitFor()
        assert(await inboxLifecycle.count() === 1,
          'A legacy team with a draft should have a Lifecycle fold only in Outbox')
        await page.screenshot({ path: join(shots, `clients-menu-unsent-${width}.png`) })
        await unsent.click()
        await page.waitForURL((url) => url.pathname === '/comms/outbox' && url.searchParams.get('unsent') === 'true')
      }
      await page.goto(`${adminUrl}/admin`, { waitUntil: 'domcontentloaded' })
      // Admin's menu is flat content homes: Clients is one row, whose home is
      // Channels, with Saved replies and Languages & translation as that page's
      // section links (admin-nav-items.tsx).
      const adminMenu = page.getByRole('navigation', { name: 'Admin', exact: true })
      const adminClients = adminMenu.getByRole('link', { name: 'Clients', exact: true })
      await adminClients.waitFor()
      assert(await adminClients.getAttribute('href') === '/comms/accounts', 'Admin Clients has the wrong home')
      await adminClients.click()
      await page.waitForURL((url) => url.pathname === '/comms/accounts')
      for (const [name, path] of [['Saved replies', '/comms/saved-replies'], ['Languages & translation', '/comms/translation-settings']]) {
        const destination = page.getByRole('main').getByRole('link', { name, exact: true })
        await destination.waitFor()
        assert(await destination.getAttribute('href') === path, `${name} has the wrong destination`)
      }
      await page.screenshot({ path: join(shots, `admin-clients-${width}.png`), fullPage: true })
      // Cold settings links seed Admin beneath the phone detail and select Admin on wider layouts.
      for (const path of ['/comms/accounts', '/comms/saved-replies', '/comms/translation-settings']) {
        await page.goto(`${adminUrl}${path}`, { waitUntil: 'domcontentloaded' })
        await page.reload({ waitUntil: 'domcontentloaded' })
        if (width >= 768) {
          await adminMenu.waitFor()
          await adminClients.waitFor()
        } else {
          await page.getByRole('button', { name: 'Back to Admin', exact: true }).click()
          await adminMenu.waitFor()
        }
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
      assert(!overflow, `${width}px layout overflows horizontally`)
      assert(errors.length === 0, `Browser errors: ${errors.join('; ')}`)
    } catch (error) {
      await page.screenshot({ path: join(shots, `clients-menu-failed-${width}.png`), fullPage: true })
      process.stderr.write(`Clients menu failed at ${width}px on ${page.url()}: ${errors.join('; ')}\n`)
      process.stderr.write(`${diagnostics.join('\n')}\n`)
      process.stderr.write(`${(await page.locator('body').innerText()).slice(0, 4_000)}\n`)
      throw error
    } finally {
      await context.close()
    }
  }
  process.stdout.write(`Clients menu workflow passed. Screenshots: ${shots}\n`)
} finally {
  await browser.close()
  await admin.stop()
}
