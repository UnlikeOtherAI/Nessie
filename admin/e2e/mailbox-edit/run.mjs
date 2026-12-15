#!/usr/bin/env node
// Editing a connected mailbox, and "Open existing", walked in the real admin.
//
//   pnpm --filter @nessie/admin test:e2e:mailbox-edit
//
// What a unit test cannot show: that Edit is on the account page, that the form
// opens on what is stored, that it posts only what the person changed, that it
// asks for the password before a mail server moves, and that the button on the
// "already connected" step lands on the account instead of nowhere.

import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'

import { adminUrl, startAdmin } from '../connected-mail/servers.mjs'
import { waitForStackSettled } from '../navigation/lib/freeze.mjs'
import { createEditFixture } from './fixtures.mjs'

const artifacts = resolve(process.env.NESSIE_MAILBOX_EDIT_ARTIFACTS_DIR
  || resolve(homedir(), '.cache/nessie-test-evidence/mailbox-edit'),
  new Date().toISOString().replace(/[:.]/g, '-'))
await mkdir(artifacts, { recursive: true })

const walk = async ({ fixture, page, shot, width }) => {
  const accountPath = `/settings/accounts/mailbox:${fixture.id}`
  const edit = page.getByRole('button', { name: 'Edit', exact: true })
  const dialog = page.getByRole('dialog', { name: 'Edit email account' })
  const save = dialog.getByRole('button', { name: 'Save', exact: true })
  // The form's fields in order: name, incoming host and port, outgoing host and port, username.
  const field = (index) => dialog.locator('input:not([type="password"]):not([type="checkbox"])').nth(index)

  await page.goto(`${adminUrl}${accountPath}`, { timeout: 120_000 })
  await edit.waitFor({ timeout: 120_000 })
  await shot('account')
  await edit.click()
  await dialog.getByRole('heading', { name: fixture.address }).waitFor()
  assert.equal(await field(0).inputValue(), 'Jakub work mail', 'the form opens on the stored name')
  assert.equal(await field(1).inputValue(), 'mail.example.test', 'and on the stored incoming server')
  assert.equal(await dialog.locator('input[type="password"]').inputValue(), '', 'a password is never read back')
  assert.equal(await dialog.getByLabel('Email', { exact: true }).count(), 0, 'the address is not a field of an edit')
  await shot('edit')

  // A rename is the name alone: nothing else is posted, so nothing is dialled.
  await field(0).fill('Front desk')
  await save.click()
  await dialog.waitFor({ state: 'detached' })
  assert.deepEqual(fixture.patches, [{ label: 'Front desk' }])

  // The two servers' controls are told apart by name, and an edit has no Automatic to fall back on.
  await edit.click()
  await dialog.getByRole('heading', { name: fixture.address }).waitFor()
  assert.equal(await dialog.getByLabel('Incoming: Port').inputValue(), '993')
  assert.equal(await dialog.getByLabel('Outgoing: Port').inputValue(), '465')
  assert.equal(await dialog.getByLabel('Outgoing: Security').locator('option').count(), 2)
  // A port that is not one is said, not dropped.
  await dialog.getByLabel('Outgoing: Port').fill('99999')
  await save.click()
  await dialog.getByText('Enter a port between 1 and 65535.').waitFor()
  assert.equal(fixture.patches.length, 1, 'nothing is sent while the form cannot be read')
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })

  // Another client renamed the account while Edit was closed.
  fixture.rename('Sales desk')
  await edit.click()
  await dialog.getByRole('heading', { name: fixture.address }).waitFor()
  assert.equal(await field(0).inputValue(), 'Sales desk', 'reopening reads the current name')
  await save.click()
  await dialog.waitFor({ state: 'detached' })
  assert.equal(fixture.patches.length, 1, 'nothing changed, nothing sent')

  // Moving a mail server asks for the password before anything is sent.
  await edit.click()
  await field(1).fill('mail.elsewhere.test')
  await save.click()
  await dialog.getByText('Enter the password to move this mailbox to another mail server.').waitFor()
  assert.equal(fixture.patches.length, 1, 'a stored password is never sent to a new host')
  await shot('password-needed')

  // The mail server's refusal is a sentence on the form; the dialog stays open.
  await dialog.locator('input[type="password"]').fill('typed-password')
  fixture.refuse(true)
  await save.click()
  await dialog.getByText('The mail server did not accept this username and password.').waitFor()
  await shot('refused')
  fixture.refuse(false)
  await save.click()
  await dialog.waitFor({ state: 'detached' })
  const moved = { imapHost: 'mail.elsewhere.test', password: 'typed-password' }
  assert.deepEqual(fixture.patches.slice(1), [moved, moved],
    'the untouched port is left out, so the server works the new one out')

  // "Open existing" on an address that is already connected opens that account.
  fixture.listed(false)
  await page.goto(`${adminUrl}/settings/accounts`, { timeout: 120_000 })
  await page.getByRole('button', { name: 'Connect email' }).click({ timeout: 120_000 })
  const connect = page.getByRole('dialog', { name: 'Connect email' })
  await connect.getByPlaceholder('name@company.com').fill(fixture.address)
  await connect.getByRole('button', { name: 'Continue' }).click()
  await connect.getByText('This email account is already connected.').waitFor()
  await shot('already-connected')
  fixture.listed(true)
  await connect.getByRole('button', { name: 'Open existing', exact: true }).click()
  await page.waitForURL((url) => decodeURIComponent(url.pathname) === accountPath)
  if (width === 390) await waitForStackSettled(page)
  await edit.waitFor()
  await shot('opened-existing')
}

const server = await startAdmin()
const browser = await chromium.launch({ headless: true,
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) })
try {
  for (const width of [1280, 390]) {
    const fixture = createEditFixture()
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    await context.addInitScript(() => {
      localStorage.setItem('nessie.admin.token', 'mailbox-edit-e2e')
      class QuietWebSocket extends EventTarget {
        static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3
        readyState = 1
        close() { this.readyState = 3; this.dispatchEvent(new Event('close')) }
        send() {}
      }
      window.WebSocket = QuietWebSocket
    })
    await context.route('**/api/**', (route, request) => fixture.respond(route, request))
    const page = await context.newPage()
    const errors = []
    const reported = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => { if (message.type() === 'error') reported.push(message.text()) })
    const shot = (name) => page.screenshot({ path: resolve(artifacts, `${width}-${name}.png`), fullPage: true })
    try {
      await walk({ fixture, page, shot, width })
    } catch (failure) {
      // A journey that stops says where the person was left: the picture, the
      // address, and what the page and the fixture reported.
      await shot('failure').catch(() => undefined)
      const screen = await page.locator('body').innerText().catch(() => '')
      console.error([
        `FAILED ${width}px at ${page.url()}`,
        `page errors: ${JSON.stringify(errors)}`,
        `console errors: ${JSON.stringify(reported.slice(0, 8))}`,
        `unmocked requests: ${JSON.stringify(fixture.unhandled)}`,
        `on screen: ${JSON.stringify(screen.replace(/\s+/g, ' ').slice(0, 900))}`,
      ].join('\n  '))
      throw failure
    }
    assert.deepEqual(errors, [])
    await context.close()
    console.log(`PASS ${width}px edit in place, password before a server move, refusal, and Open existing`)
  }
} finally { await browser.close(); await server.stop() }
console.log(`Artifacts: ${artifacts}`)
