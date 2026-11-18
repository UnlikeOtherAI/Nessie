import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import * as schemas from '@nessie/schemas'
import ts from 'typescript'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

// The Microsoft 365 surfaces over the fixture: the Microsoft 365 page, a
// Microsoft account's Permissions, the built-in rows on Apps and the in-chat
// request cards. `MS_E2E_MODE=before` photographs the same states on the base
// revision and skips the assertions only the branch can pass. Nothing calls
// Microsoft: Connect lands on a local stand-in and the request it would send
// is read back from the fixture.

const mode = process.env.MS_E2E_MODE === 'before' ? 'before' : 'after'
const shots = resolve(process.env.MS_E2E_SHOTS ?? resolve(REPO_ROOT, 'e2e/screenshots/microsoft-permissions'), mode)
await mkdir(shots, { recursive: true })
const admin = await startAdmin({ reuseExisting: false })
const html = await (await fetch(`${ADMIN_URL}/e2e/microsoft-permissions/index.html`)).text()
const browser = await launchBrowser()
const errors = []
const VIEWPORTS = [['desktop', { width: 1440, height: 1000 }], ['phone', { width: 390, height: 844 }]]

// The revision's own built-in listing: the file holds plain data and type-only
// imports, so transpiling it is enough to read it without the API's types.
const listingSource = await readFile(resolve(REPO_ROOT, 'api/src/db/builtin-apps.ts'), 'utf8')
const listingModule = ts.transpileModule(listingSource, {
  compilerOptions: { module: ts.ModuleKind.ESNext },
}).outputText
const { BUILTIN_APP_LISTINGS } = await import(`data:text/javascript;base64,${Buffer.from(listingModule).toString('base64')}`)

// A Microsoft account that granted mail, calendar reading, chats and OneDrive,
// asked for SharePoint too, and blocked chats here. The base server returns no
// capability rows for Microsoft (its serializer knew only Google's catalog);
// the branch's rows are the Microsoft catalog read against the same grant.
const GRANTED = ['Mail.Read', 'User.Read', 'openid', 'profile', 'email', 'offline_access', 'Calendars.Read',
  'Chat.Read', 'Files.Read']
const REQUESTED = new Set(['outlook.mail.read', 'outlook.calendar.read', 'teams.chats.read', 'onedrive.read',
  'sharepoint.read'])
const capabilities = mode === 'before' ? [] : schemas.MICROSOFT_CAPABILITIES.map((capability) => {
  const granted = schemas.microsoftCapabilityIsGranted(capability.id, GRANTED)
  return { id: capability.id, label: capability.label, explains: capability.explains, risk: capability.risk,
    granted, declined: !granted && REQUESTED.has(capability.id), blocked: false, adminConsent: capability.adminConsent }
})
const fixtureData = JSON.stringify({ listings: BUILTIN_APP_LISTINGS, grantedScopes: GRANTED, capabilities })

const contextFor = async (viewport) => {
  const context = await browser.newContext({ viewport, locale: 'en-GB', colorScheme: 'light' })
  for (const pattern of ['**/settings/**', '**/admin/**']) {
    await context.route(pattern, (route) => route.request().isNavigationRequest()
      ? route.fulfill({ body: html, contentType: 'text/html' }) : route.continue())
  }
  await context.route('**/__ms-fixture/data.json', (route) =>
    route.fulfill({ body: fixtureData, contentType: 'application/json' }))
  await context.route('**/microsoft-consent-fixture', (route) =>
    route.fulfill({ body: '<p>Microsoft consent</p>', contentType: 'text/html' }))
  const page = await context.newPage()
  page.setDefaultTimeout(60000)
  page.setDefaultNavigationTimeout(180000)
  page.on('pageerror', (error) => { errors.push(error.message); console.error(error.message) })
  page.on('console', (message) => { if (message.type() === 'warning') console.warn(message.text()) })
  return { context, page }
}

// A picture is taken after the page has settled, never mid-arrival.
const photograph = async (page, name, size) => {
  await page.waitForTimeout(300)
  await page.screenshot({ path: resolve(shots, `${name}-${size}.png`), fullPage: true })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${name} scrolls sideways`)
}

const request = (page) => page.evaluate(() => JSON.parse(sessionStorage.getItem('ms-fixture-request')))

try {
  for (const [size, viewport] of VIEWPORTS) {
    const { context, page } = await contextFor(viewport)
    // 1. The Microsoft 365 page before any account is connected.
    await page.goto(`${ADMIN_URL}/admin/apps/integrations/microsoft-365`)
    await page.getByRole('heading', { name: 'Microsoft 365' }).first().waitFor()
    if (mode === 'after') await page.getByRole('button', { name: 'Grant all you can grant yourself' }).waitFor()
    else await page.getByRole('button', { name: 'Sign in with Microsoft' }).waitFor()
    await photograph(page, 'microsoft-365-page', size)

    if (mode === 'after' && size === 'desktop') {
      const { MICROSOFT_CAPABILITIES, SELF_GRANTABLE_MICROSOFT_CAPABILITIES } = schemas
      assert.equal(await page.getByRole('switch').count(), MICROSOFT_CAPABILITIES.length)
      // Only the administrator-only permission starts off, and it is marked.
      assert.equal(await page.getByText('Needs administrator approval', { exact: true }).count(), 1)
      assert.equal(await page.getByRole('switch', { name: 'Read channel messages' }).isChecked(), false)
      await page.getByRole('button', { name: 'Grant all you can grant yourself' }).click()
      await page.waitForURL('**/microsoft-consent-fixture')
      assert.deepEqual((await request(page)).capabilities, [...SELF_GRANTABLE_MICROSOFT_CAPABILITIES])
      await page.goto(`${ADMIN_URL}/admin/apps/integrations/microsoft-365`)
      await page.getByRole('button', { name: 'Grant all you can grant yourself' }).waitFor()
      for (const box of await page.getByRole('switch').all()) await box.uncheck()
      assert.equal(await page.getByRole('button', { name: 'Grant selected permissions' }).isDisabled(), true)
      await page.getByRole('switch', { name: 'Create Teams meeting links' }).check()
      await page.getByRole('button', { name: 'Grant selected permissions' }).click()
      await page.waitForURL('**/microsoft-consent-fixture')
      assert.deepEqual((await request(page)).capabilities, ['teams.meetings.create'])
    }

    // 2. A connected Microsoft account's own page.
    await page.evaluate(() => sessionStorage.setItem('ms-fixture-connected', '1'))
    await page.goto(`${ADMIN_URL}/settings/accounts/comms:ms-fixture`)
    await page.getByText('alex@unlikeother.ai').first().waitFor()
    if (mode === 'after') {
      const permissions = page.getByTestId('connection-permissions')
      await permissions.waitFor()
      await permissions.getByRole('button', { name: 'Unblock', exact: true }).waitFor()
      await permissions.getByRole('button', { name: 'Ask again', exact: true }).waitFor()
    }
    await photograph(page, 'microsoft-account', size)
    if (mode === 'after' && size === 'desktop') {
      const permissions = page.getByTestId('connection-permissions')
      assert.equal(await permissions.locator('[data-microsoft-product]').count(), schemas.MICROSOFT_CAPABILITIES.length)
      await permissions.getByRole('button', { name: 'Unblock', exact: true }).click()
      await permissions.getByRole('button', { name: 'Block', exact: true }).first().waitFor()
      assert.equal(await page.evaluate(() => sessionStorage.getItem('ms-fixture-blocked')), '[]')
      await page.getByRole('button', { name: 'Grant all you can grant yourself' }).click()
      await page.waitForURL('**/microsoft-consent-fixture')
      assert.equal((await request(page)).connectionId, 'ms-fixture')
      await page.evaluate(() => sessionStorage.removeItem('ms-fixture-blocked'))
    }

    // 3. The Microsoft 365 page with that account: open it to change permissions.
    if (mode === 'after') {
      await page.goto(`${ADMIN_URL}/admin/apps/integrations/microsoft-365`)
      await page.getByRole('button', { name: 'Sign in with another Microsoft account' }).waitFor()
      await page.getByText('alex@unlikeother.ai').first().waitFor()
      await photograph(page, 'microsoft-365-page-connected', size)
    }

    // 4. Apps → All apps: the built-in rows.
    await page.goto(`${ADMIN_URL}/admin/apps?tier=all`)
    try {
      await page.getByText('Outlook Mail', { exact: true }).first().waitFor({ timeout: 20000 })
    } catch (error) {
      await page.screenshot({ path: resolve(shots, `apps-failure-${size}.png`), fullPage: true })
      console.error((await page.locator('body').innerText()).slice(0, 2000))
      throw error
    }
    if (mode === 'after') {
      for (const name of ['Outlook Calendar', 'Microsoft Teams', 'OneDrive', 'SharePoint', 'Microsoft Excel']) {
        await page.getByText(name, { exact: true }).first().waitFor()
      }
    }
    await photograph(page, 'apps-builtin', size)

    // 5. The in-chat request cards (new: no equivalent on the base).
    if (mode === 'after') {
      await page.goto(`${ADMIN_URL}/e2e/microsoft-permissions/cards.html`)
      await page.getByText('Microsoft account needed', { exact: true }).waitFor()
      await page.getByText('Permission needed', { exact: true }).waitFor()
      assert.equal(await page.getByRole('link', { name: 'Connect Microsoft' }).getAttribute('href'),
        '/admin/apps/integrations/microsoft-365')
      assert.equal(await page.getByRole('link', { name: 'Manage Microsoft 365' }).getAttribute('href'),
        '/admin/apps/integrations/microsoft-365')
      await photograph(page, 'microsoft-chat-cards', size)
    }
    await context.close()
  }
  assert.deepEqual(errors, [])
  console.log(`microsoft-permissions (${mode}): passed`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
