// Real Clients menu and shared creation dialog, with test-scoped API responses.
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { createCommsPage } from './browser-context.mjs'
import { createCommsFixtures } from './fixtures.mjs'

const shots = process.env.COMMS_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'clients-menu', 'screenshots')
const assert = (value, message) => { if (!value) throw new Error(message) }

await mkdir(shots, { recursive: true })
const admin = await startAdmin()
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
try {
  await warmAdmin(browser, '/comms')
  for (const [width, height] of [[320, 844], [820, 1180], [1280, 800]]) {
    const { context, page } = await createCommsPage(browser, createCommsFixtures(), width, height)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    try {
      await page.goto(`${adminUrl}/comms`, { waitUntil: 'domcontentloaded' })
      const menu = page.getByRole('navigation', { name: 'Clients', exact: true })
      const inbox = menu.getByRole('button', { name: 'Inbox', exact: true })
      const contacts = menu.getByRole('button', { name: 'Contacts', exact: true })
      const inboxMine = menu.locator('a[href="/comms/inbox?view=mine"]')
      const contactsAll = menu.locator('a[href="/comms/customers?view=all"]')
      await inboxMine.waitFor()
      await contactsAll.waitFor()
      assert(await menu.getByRole('link', { name: /^Inbox/ }).count() === 0, 'Inbox is still a destination')
      assert(await menu.getByRole('link', { name: 'Contacts', exact: true }).count() === 0,
        'Contacts is still a destination')
      const headerStyle = await menu.locator('.sidebar-menu-header').evaluateAll((headers) => headers.map((header) => ({
        chevrons: header.querySelectorAll('.sidebar-menu-chevron').length,
        uppercase: getComputedStyle(header.querySelector('[data-menu-part="label"]')).textTransform,
      })))
      assert(headerStyle.length === 2 && headerStyle.every((header) => header.chevrons === 1
        && header.uppercase === 'uppercase'), `Section headers do not match Channels: ${JSON.stringify(headerStyle)}`)
      const dashboard = menu.getByRole('link', { name: 'Dashboard', exact: true })
      const channels = menu.getByRole('link', { name: 'Channels', exact: true })
      for (const destination of [dashboard, channels]) {
        assert(await destination.evaluate((node) => getComputedStyle(node).textTransform) === 'none',
          'A standalone destination is styled as a section heading')
      }
      await page.mouse.move(width - 30, height - 30)
      await page.screenshot({ path: join(shots, `clients-menu-${width}.png`), fullPage: true })

      const before = page.url()
      await inbox.click()
      await inboxMine.waitFor({ state: 'detached' })
      assert(page.url() === before, 'Folding Inbox navigated')
      assert(await contacts.getAttribute('aria-expanded') === 'true', 'Folding Inbox closed Contacts')
      await inbox.click()
      await inboxMine.waitFor()

      await contacts.focus()
      await page.keyboard.press('Enter')
      await contactsAll.waitFor({ state: 'detached' })
      assert(page.url() === before, 'Folding Contacts navigated')
      assert(await inbox.getAttribute('aria-expanded') === 'true', 'Folding Contacts closed Inbox')
      await menu.getByRole('button', { name: 'Add contact', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: 'Add client', exact: true })
      await dialog.waitFor()
      await dialog.getByLabel(/^Name\s*\*?$/).waitFor()
      assert(await dialog.getByRole('combobox').count() === 0, 'Creation asks for a team already selected in the shell')
      assert(page.url() === before, 'The Contacts plus left the current screen')
      await page.screenshot({ path: join(shots, `clients-menu-add-${width}.png`), fullPage: true })
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'detached' })
      assert(page.url() === before, 'Dismissing creation left the current screen')
      assert(await contacts.getAttribute('aria-expanded') === 'false', 'Creation reopened a collapsed Contacts section')
      await contacts.click()
      await contactsAll.waitFor()

      for (const [destination, path] of [[dashboard, '/comms/dashboard'], [channels, '/comms/accounts']]) {
        const origin = page.url()
        await destination.click()
        await page.waitForURL((url) => url.pathname === path)
        if (page.url() !== origin) {
          await page.goBack()
          await menu.waitFor()
        }
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
      assert(!overflow, `${width}px layout overflows horizontally`)
      assert(errors.length === 0, `Browser errors: ${errors.join('; ')}`)
    } finally {
      await context.close()
    }
  }
  process.stdout.write(`Clients menu workflow passed. Screenshots: ${shots}\n`)
} finally {
  await browser.close()
  await admin.stop()
}
