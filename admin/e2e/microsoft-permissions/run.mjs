import assert from 'node:assert/strict'
import { mkdir, readdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import * as schemas from '@nessie/schemas/microsoft-capabilities'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { installPermissionSession } from '../navigation/lib/permission-session.mjs'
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

// The revision's own built-in listings: Nessie's manifest files of kind `builtin`, read as plain data.
const appsDirectory = resolve(REPO_ROOT, 'packages/nessie-apps/apps')
const manifestFiles = (await readdir(appsDirectory)).filter((name) => name.endsWith('.json'))
const BUILTIN_APP_LISTINGS = (await Promise.all(manifestFiles
  .map(async (name) => JSON.parse(await readFile(resolve(appsDirectory, name), 'utf8')))))
  .filter((entry) => entry.kind === 'builtin')
  .map(({ catalogId, slug, listing }) => ({ id: catalogId, slug, ...listing }))

// A Microsoft account that granted mail, calendar reading, chats and OneDrive,
// asked for SharePoint too, and blocked chats here. The base server returns no
// capability rows for Microsoft (its serializer knew only Google's catalog);
// the branch's rows are the Microsoft catalog read against the same grant.
const GRANTED = ['Mail.Read', 'User.Read', 'openid', 'profile', 'email', 'offline_access', 'Calendars.Read',
  'Chat.Read', 'Files.Read']
const REQUESTED = new Set(['mail.read', 'calendar.read', 'teams.chats.read', 'onedrive.read',
  'sharepoint.read'])
const capabilities = mode === 'before' ? [] : schemas.MICROSOFT_CAPABILITIES.map((capability) => {
  const granted = schemas.microsoftCapabilityIsGranted(capability.id, GRANTED)
  return { id: capability.id, label: capability.label, explains: capability.explains, risk: capability.risk,
    granted, declined: !granted && REQUESTED.has(capability.id), blocked: false, adminConsent: capability.adminConsent }
})
const fixtureData = JSON.stringify({ listings: BUILTIN_APP_LISTINGS, grantedScopes: GRANTED, capabilities })

const contextFor = async (viewport, admission) => {
  const context = await browser.newContext({ viewport, locale: 'en-GB', colorScheme: 'light' })
  await installPermissionSession(context, admission)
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
    const admission = mode === 'after' && size === 'desktop' ? Promise.withResolvers() : null
    const { context, page } = await contextFor(viewport, admission?.promise)
    // 1. The Microsoft 365 page before any account is connected.
    const integrationUrl = `${ADMIN_URL}/admin/apps/integrations/microsoft-365`
    if (admission) {
      // Hold every session response during startup, including simultaneous
      // reads. The picker must wait until the local team is admitted.
      let ready
      try {
        await Promise.all([page.waitForRequest('**/api/auth/me'), page.goto(integrationUrl)])
        assert.equal(await page.getByRole('switch').count(), 0)
        assert.equal(await page.getByRole('button', { name: 'Grant all you can grant yourself' }).count(), 0)
        ready = page.waitForResponse('**/api/auth/me')
      } finally {
        admission.resolve()
      }
      const response = await ready
      assert.equal(response.status(), 200)
      assert.equal((await response.json()).data.context.teamId, 'design')
    } else {
      await page.goto(integrationUrl)
    }
    await page.getByRole('heading', { name: 'Microsoft 365' }).first().waitFor()
    if (mode === 'after') await page.getByRole('button', { name: 'Grant all you can grant yourself' }).waitFor()
    else await page.getByRole('button', { name: 'Sign in with Microsoft' }).waitFor()
    await photograph(page, 'microsoft-365-page', size)

    if (mode === 'after' && size === 'desktop') {
      const { MICROSOFT_CAPABILITIES, selfGrantableMicrosoftCapabilities } = schemas
      assert.equal(await page.getByRole('switch').count(), MICROSOFT_CAPABILITIES.length)
      // Only the administrator-only permission starts off, and it is marked.
      assert.equal(await page.getByText('Needs administrator approval', { exact: true }).count(), 1)
      assert.equal(await page.getByRole('switch', { name: 'Read channel messages' }).isChecked(), false)
      await page.getByRole('button', { name: 'Grant all you can grant yourself' }).click()
      await page.waitForURL('**/microsoft-consent-fixture')
      assert.deepEqual((await request(page)).capabilities, selfGrantableMicrosoftCapabilities())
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
      const reconnect = await request(page)
      assert.equal(reconnect.connectionId, 'ms-fixture')
      assert.deepEqual(reconnect.capabilities, schemas.selfGrantableMicrosoftCapabilities())
      await page.evaluate(() => sessionStorage.removeItem('ms-fixture-blocked'))
    }

    // 3. The Microsoft 365 page with that account: open it to change permissions.
    if (mode === 'after') {
      await page.goto(`${ADMIN_URL}/admin/apps/integrations/microsoft-365`)
      await page.getByRole('button', { name: 'Sign in with another Microsoft account' }).waitFor()
      await page.getByText('alex@unlikeother.ai').first().waitFor()
      await photograph(page, 'microsoft-365-page-connected', size)
    }

    // 4. Apps → All apps, searched for Microsoft: the built-in rows it finds.
    await page.goto(`${ADMIN_URL}/admin/apps?tier=all`)
    await page.getByPlaceholder('Search apps…').fill('Microsoft')
    await page.getByText('Outlook Mail', { exact: true }).first().waitFor()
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
