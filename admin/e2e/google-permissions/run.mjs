import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { GOOGLE_REGISTRATION_DEFAULT_CAPABILITIES } from '@nessie/schemas'
import { GOOGLE_CAPABILITIES } from '@nessie/schemas/google-capabilities'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { installPermissionSession } from '../navigation/lib/permission-session.mjs'
import { runNativeConversationReturn, runNativeGoogleJourneys } from './native.mjs'

const screenshots = resolve(REPO_ROOT, 'e2e/screenshots/google-permissions')
await mkdir(screenshots, { recursive: true })
const admin = await startAdmin({ reuseExisting: false })
const html = await (await fetch(`${ADMIN_URL}/e2e/google-permissions/index.html`)).text()
const browser = await launchBrowser()
const context = await browser.newContext({ viewport: { width: 1280, height: 1000 }, locale: 'en-GB' })
await installPermissionSession(context)
const errors = []
const page = await context.newPage()
page.setDefaultTimeout(60000)
page.setDefaultNavigationTimeout(180000)
page.on('pageerror', (error) => { errors.push(error.message); console.error(error.message) })
for (const pattern of ['**/settings/**', '**/admin/**', '**/chat/**']) {
  await context.route(pattern, (route) => route.request().isNavigationRequest()
    ? route.fulfill({ body: html, contentType: 'text/html' }) : route.continue())
}
await context.route('**/google-consent-fixture', (route) => route.fulfill({ body: '<p>Google consent</p>', contentType: 'text/html' }))
const open = () => page.goto(`${ADMIN_URL}/settings/google`)
const openChatCards = () => page.goto(`${ADMIN_URL}/chat/google-cards`)
const request = () => page.evaluate(() => JSON.parse(sessionStorage.getItem('google-fixture-request')))
// Each permission wears its Google product's mark, in catalog order; every
// capability id is prefixed with the product it opens.
const expectedProducts = GOOGLE_CAPABILITIES.map(({ id }) => id.split('.')[0])
const productIcons = (scope) => page.locator(`${scope} svg[data-google-product]`)
  .evaluateAll((icons) => icons.map((icon) => icon.getAttribute('data-google-product')))
try {
  await runNativeConversationReturn({ browser, html })
  // A person with no Google account is asked to connect one, and the card's
  // button lands on the first-connection picker rather than an account list.
  await openChatCards()
  await page.getByText('Google account needed', { exact: true }).waitFor()
  await page.getByText('Permission needed', { exact: true }).waitFor()
  assert.deepEqual(await productIcons('[data-testid="google-scope-request-card"]'), ['gmail', 'calendar'])
  assert.equal(await page.getByRole('link', { name: 'Manage Google services' }).getAttribute('href'), '/settings/google')
  await page.screenshot({ path: resolve(screenshots, 'google-chat-cards.png'), fullPage: true })
  await page.getByRole('link', { name: 'Connect Google' }).click()
  await page.waitForURL('**/settings/google')
  await page.getByRole('button', { name: 'Grant all permissions' }).waitFor()
  // Until the operator approves them, Drive, Docs, Sheets and Slides read
  // "Not available yet", cannot be switched on, and Grant all never asks
  // Google for them (it would show everyone the unverified-app warning).
  // Checked before the admin journeys so it never depends on their navigation.
  await page.evaluate(() => sessionStorage.setItem('google-fixture-operator-default', '1'))
  await open()
  await page.getByRole('button', { name: 'Grant all permissions' }).waitFor()
  assert.equal(await page.getByTestId(/^capability-not-enabled-/).count(),
    GOOGLE_CAPABILITIES.length - GOOGLE_REGISTRATION_DEFAULT_CAPABILITIES.length)
  assert.equal(await page.getByRole('switch', { name: 'Find and read your Google Drive files' }).isDisabled(), true)
  await page.screenshot({ path: resolve(screenshots, 'google-operator-default.png'), fullPage: true })
  await page.getByRole('button', { name: 'Grant all permissions' }).click()
  await page.waitForURL('**/google-consent-fixture')
  assert.deepEqual((await request()).capabilities, [...GOOGLE_REGISTRATION_DEFAULT_CAPABILITIES])
  await page.evaluate(() => sessionStorage.removeItem('google-fixture-operator-default'))
  await page.goto(`${ADMIN_URL}/admin/agents`)
  // The admin menu's sections, in their current order; `allTextContents` reads at once, so wait for the first.
  const sections = page.locator('nav .sidebar-menu-label').filter({ visible: true })
  await sections.first().waitFor()
  assert.deepEqual((await sections.allTextContents()).slice(0, 3), ['Agents', 'Workflows', 'Computers'])
  const appsHome = page.getByRole('link', { name: 'Apps and connections', exact: true })
  assert.equal(await appsHome.getAttribute('href'), '/admin/apps')
  await page.goto(`${ADMIN_URL}/admin/personal/google`)
  await page.waitForURL('**/admin/personal/google')
  await page.getByRole('button', { name: 'Grant all permissions' }).waitFor()
  assert.equal(await appsHome.getAttribute('aria-current'), 'page')
  await page.screenshot({ path: resolve(screenshots, 'google-in-admin.png'), fullPage: true })
  await page.evaluate(() => sessionStorage.setItem('google-fixture-connected', '1'))
  await page.reload()
  await page.getByText('alex@example.com', { exact: true }).click()
  await page.waitForURL('**/admin/personal/google/comms:google-fixture')
  await page.getByRole('button', { name: 'Grant all permissions' }).waitFor()
  assert.equal(await appsHome.getAttribute('aria-current'), 'page')
  await page.getByRole('button', { name: 'Back to Google', exact: true }).click()
  await page.waitForURL('**/admin/personal/google')
  await page.evaluate(() => sessionStorage.removeItem('google-fixture-connected'))
  await open()
  assert.equal(await appsHome.count(), 0)
  await page.getByRole('button', { name: 'Grant all permissions' }).waitFor()
  assert.equal(await page.getByRole('switch').count(), GOOGLE_CAPABILITIES.length)
  assert.deepEqual(await productIcons('.settings-group'), expectedProducts)
  assert.deepEqual(await page.locator('.settings-group svg[data-google-product]').first().boundingBox()
    .then((box) => [box?.width, box?.height]), [20, 20])
  const googleLink = page.getByRole('link', { name: 'Google', exact: true })
  assert.equal(await googleLink.getAttribute('href'), '/settings/google')
  assert.equal(await googleLink.getAttribute('aria-current'), 'page')
  const googleMark = googleLink.locator('svg[aria-hidden="true"][viewBox="0 0 488 512"]')
  await googleMark.waitFor({ state: 'visible' })
  const markBox = await googleMark.boundingBox()
  assert.deepEqual([markBox?.width, markBox?.height], [16, 16])
  await page.screenshot({ path: resolve(screenshots, 'google-desktop.png'), fullPage: true })
  await page.getByRole('button', { name: 'Grant all permissions' }).click()
  await page.waitForURL('**/google-consent-fixture')
  assert.deepEqual((await request()).capabilities, GOOGLE_CAPABILITIES.map(({ id }) => id))
  await open()
  // `all()` does not wait, so collect the switches only once the picker is up.
  await page.getByRole('button', { name: 'Grant all permissions' }).waitFor()
  for (const box of await page.getByRole('switch').all()) await box.uncheck()
  assert.equal(await page.getByRole('button', { name: 'Grant selected permissions' }).isDisabled(), true)
  await page.getByLabel('Read your calendar', { exact: false }).check()
  await page.getByRole('button', { name: 'Grant selected permissions' }).click()
  await page.waitForURL('**/google-consent-fixture')
  assert.deepEqual((await request()).capabilities, ['calendar.read'])
  await page.evaluate(() => sessionStorage.setItem('google-fixture-connected', '1'))
  await open()
  await page.getByText('alex@example.com', { exact: true }).click()
  await page.waitForURL('**/settings/google/comms:google-fixture')
  await page.getByRole('button', { name: 'Grant all permissions' }).waitFor()
  await page.getByRole('button', { name: 'Unblock', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Ask again', exact: true }).waitFor()
  assert.deepEqual(await productIcons('[data-testid="connection-permissions"]'), expectedProducts)
  await page.screenshot({ path: resolve(screenshots, 'google-account.png'), fullPage: true })
  await page.getByRole('button', { name: 'Grant all permissions' }).click()
  await page.waitForURL('**/google-consent-fixture')
  assert.equal((await request()).connectionId, 'google-fixture')
  assert.deepEqual((await request()).capabilities, GOOGLE_CAPABILITIES.map(({ id }) => id))
  await page.goto(`${ADMIN_URL}/settings/accounts/comms:google-fixture`)
  await page.waitForURL('**/settings/google/comms:google-fixture')
  await page.goto(`${ADMIN_URL}/settings/accounts?connected=google`)
  await page.waitForURL('**/settings/google')
  await page.getByText('Google connected.', { exact: false }).waitFor()
  await page.evaluate(() => {
    sessionStorage.removeItem('google-fixture-connected')
    sessionStorage.setItem('google-fixture-unavailable', '1')
  })
  await open()
  await page.getByText('Google is not set up on this deployment.', { exact: false }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Grant all permissions' }).isDisabled(), true)
  await page.evaluate(() => {
    sessionStorage.removeItem('google-fixture-unavailable')
    sessionStorage.setItem('google-fixture-start-error', '1')
  })
  await open()
  await page.getByRole('button', { name: 'Grant all permissions' }).click()
  await page.getByText('Google could not start the connection. Try again.').waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: resolve(screenshots, 'google-phone.png'), fullPage: true })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  await openChatCards()
  await page.getByRole('link', { name: 'Connect Google' }).waitFor()
  await page.screenshot({ path: resolve(screenshots, 'google-chat-cards-phone.png'), fullPage: true })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  assert.deepEqual(errors, [])
  await runNativeGoogleJourneys({ browser, html, screenshots })
  console.log(`Google permission journeys passed. Screenshots: ${screenshots}`)
} catch (error) {
  console.error(await page.locator('body').innerText())
  throw error
} finally {
  await context.close()
  await browser.close()
  await stopProcess(admin)
}
