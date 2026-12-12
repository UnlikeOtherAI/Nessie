#!/usr/bin/env node
// A cached CRM or contact read must disappear when a mounted page loses access on refetch.
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

import { createCommsFixtures } from './fixtures.mjs'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'

const assert = (value, message) => { if (!value) throw new Error(message) }
const shots = join(homedir(), '.nessie', 'testing', 'comms-20260928', 'screenshots')
const denied = (route) => route.fulfill({
  status: 403,
  contentType: 'application/json',
  body: JSON.stringify({ error: { code: 'FORBIDDEN', message: 'Access revoked' } }),
})

const run = async () => {
  await mkdir(shots, { recursive: true })
  const admin = await startAdmin()
  const browser = await chromium.launch({
    headless: true, executablePath: process.env.CHROMIUM_PATH || undefined,
  })
  try {
    await warmAdmin(browser, '/comms')
    const fixture = createCommsFixtures()
    let denyDetail = false
    let denyContacts = false
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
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
    await context.route('**/api/**', (route, request) => {
      const path = new URL(request.url()).pathname
      if (denyDetail && path.startsWith('/api/v1/comms/customers/hubspot/')) return denied(route)
      if (denyContacts && path === '/api/v1/comms/contacts') return denied(route)
      return fixture.respond(route, request)
    })
    const page = await context.newPage()
    page.setDefaultTimeout(20_000)
    page.setDefaultNavigationTimeout(60_000)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    // A CRM record no contact is linked to, as a lifecycle stage opens it.
    await page.goto(`${adminUrl}/comms/customers/hubspot/portal-123/contact-12`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { name: 'Casey Morgan' }).waitFor()

    denyDetail = true
    await page.evaluate(async () => {
      const { adminQueryClient } = await import('/src/providers/QueryProvider.tsx')
      await adminQueryClient.refetchQueries({ queryKey: ['comms-crm', 'customer'] })
    })
    await page.getByText('Customer record is unavailable.').waitFor()
    assert(await page.getByRole('heading', { name: 'Casey Morgan' }).count() === 0,
      'a denied customer refetch retained the cached name in the title')
    await page.getByRole('heading', { name: 'Customer', exact: true }).waitFor()
    await page.screenshot({ path: join(shots, 'customer-revoked-detail.png'), fullPage: true })

    // Contacts: a list whose refetch is refused shows the refusal, not the rows it held.
    await page.goto(`${adminUrl}/comms/customers`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('link', { name: 'Casey Morgan' }).waitFor()
    denyContacts = true
    await page.evaluate(async () => {
      const { adminQueryClient } = await import('/src/providers/QueryProvider.tsx')
      await adminQueryClient.refetchQueries({ queryKey: ['comms-contacts', 'list'] })
    })
    await page.getByText('Could not load contacts.').waitFor()
    assert(await page.getByRole('link', { name: 'Casey Morgan' }).count() === 0,
      'a denied contacts refetch retained the cached contact list')
    await page.screenshot({ path: join(shots, 'customer-revoked-directory.png'), fullPage: true })
    assert(errors.length === 0, `Browser errors: ${errors.join('\n')}`)
    await context.close()
    process.stdout.write('Comms CRM revoked-refetch browser case passed.\n')
  } finally {
    await browser.close()
    await admin.stop()
  }
}

run().catch((error) => { process.stderr.write(`${error.stack || error}\n`); process.exitCode = 1 })
