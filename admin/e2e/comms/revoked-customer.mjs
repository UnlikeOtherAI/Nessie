#!/usr/bin/env node
// A cached CRM or contact read must disappear when a mounted page loses access on refetch.
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'

import { contactCrmSchema } from './contact-crm.mjs'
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
  const browser = withShellBoot(await chromium.launch({
    headless: true, executablePath: process.env.CHROMIUM_PATH || undefined,
  }))
  try {
    await warmAdmin(browser, '/comms')
    const fixture = createCommsFixtures()
    let denyDetail = false
    let denyContacts = false
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    await context.addInitScript(() => {
      localStorage.setItem('nessie.admin.token', 'connected-mail-e2e-token')
    })
    // The tab's activity socket, answered here: a contacts hint is what makes a
    // mounted page read again, as it does when someone else changes a client.
    let socket = null
    await context.routeWebSocket('**/api/activity*', (connection) => {
      socket = connection
      connection.onMessage((raw) => {
        const frame = JSON.parse(String(raw))
        if (frame.type === 'set_subscriptions') connection.send(JSON.stringify({
          type: 'subscribed', scopes: frame.scopes, snapshot: { agents: [] },
        }))
      })
    })
    const contactsChanged = async () => {
      for (let tries = 0; !socket && tries < 100; tries += 1) await new Promise((done) => setTimeout(done, 100))
      assert(socket, 'the activity socket never connected')
      socket.send(JSON.stringify({ type: 'event', event: 'comms.contacts.updated', data: {}, ts: new Date().toISOString() }))
    }
    // The person page reads the CRM record itself and, should that fail, the
    // record's basic summary; a revocation refuses both.
    const record = (path) => path.startsWith('/api/comms/crm-records/contacts/hubspot/')
      && path.endsWith('/records/contact-12')
    await context.route('**/api/**', (route, request) => {
      const path = new URL(request.url()).pathname
      if (denyDetail && (path.startsWith('/api/comms/customers/hubspot/') || record(path))) return denied(route)
      if (denyContacts && path === '/api/comms/contacts') return denied(route)
      if (record(path)) return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: {
        schema: contactCrmSchema(fixture.ids.team),
        record: { id: 'contact-12', displayName: 'Casey Morgan', version: '1',
          values: { firstname: 'Casey Morgan' }, redactedKeys: [] },
      } }) })
      if (path.startsWith('/api/comms/newsletter/records/')) return route.fulfill({
        contentType: 'application/json', body: JSON.stringify({ data: { recent: [], skipped: [] } }),
      })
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
    await page.getByTestId('person-reach').getByText('Not reached yet').waitFor()

    denyDetail = true
    await contactsChanged()
    await page.getByText(/^CRM fields could not be loaded/).waitFor()
    assert(await page.getByRole('heading', { name: 'Casey Morgan' }).count() === 0,
      'a denied customer refetch retained the cached name in the title')
    assert(await page.getByRole('heading', { name: 'Emails and numbers' }).count() === 0,
      'a denied customer refetch retained the person\'s emails and numbers')
    await page.getByRole('heading', { name: 'Customer', exact: true }).waitFor()
    await page.screenshot({ path: join(shots, 'customer-revoked-detail.png'), fullPage: true })

    // Contacts: a list whose refetch is refused shows the refusal, not the rows it held.
    await page.goto(`${adminUrl}/comms/customers`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('link', { name: 'Casey Morgan' }).waitFor()
    denyContacts = true
    await contactsChanged()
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
