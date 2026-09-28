import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { GOOGLE_CAPABILITIES } from '@nessie/schemas'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const screenshots = resolve(REPO_ROOT, 'e2e/screenshots/google-permissions')
await mkdir(screenshots, { recursive: true })
const admin = await startAdmin()
const html = await (await fetch(`${ADMIN_URL}/e2e/google-permissions/index.html`)).text()
const browser = await launchBrowser()
const context = await browser.newContext({ viewport: { width: 1280, height: 1000 }, locale: 'en-GB' })
const errors = []
const page = await context.newPage()
page.setDefaultTimeout(60000)
page.setDefaultNavigationTimeout(180000)
page.on('pageerror', (error) => { errors.push(error.message); console.error(error.message) })
for (const pattern of ['**/settings/**', '**/chat/**']) {
  await context.route(pattern, (route) => route.request().isNavigationRequest()
    ? route.fulfill({ body: html, contentType: 'text/html' }) : route.continue())
}
await context.route('**/google-consent-fixture', (route) => route.fulfill({ body: '<p>Google consent</p>', contentType: 'text/html' }))
const open = () => page.goto(`${ADMIN_URL}/settings/google`)
const openChatCards = () => page.goto(`${ADMIN_URL}/chat/google-cards`)
const request = () => page.evaluate(() => JSON.parse(sessionStorage.getItem('google-fixture-request')))
try {
  // A person with no Google account is asked to connect one, and the card's
  // button lands on the first-connection picker rather than an account list.
  await openChatCards()
  await page.getByText('Google account needed', { exact: true }).waitFor()
  await page.getByText('Permission needed', { exact: true }).waitFor()
  assert.equal(await page.getByRole('link', { name: 'Manage Google services' }).getAttribute('href'), '/settings/google')
  await page.screenshot({ path: resolve(screenshots, 'google-chat-cards.png'), fullPage: true })
  await page.getByRole('link', { name: 'Connect Google' }).click()
  await page.waitForURL('**/settings/google')
  await page.getByRole('button', { name: 'Grant all permissions' }).waitFor()
  await open()
  await page.getByRole('button', { name: 'Grant all permissions' }).waitFor()
  assert.equal(await page.getByRole('checkbox').count(), GOOGLE_CAPABILITIES.length)
  await page.locator('svg[data-icon="google"]').waitFor()
  await page.screenshot({ path: resolve(screenshots, 'google-desktop.png'), fullPage: true })
  await page.getByRole('button', { name: 'Grant all permissions' }).click()
  await page.waitForURL('**/google-consent-fixture')
  assert.deepEqual((await request()).capabilities, GOOGLE_CAPABILITIES.map(({ id }) => id))
  await open()
  for (const box of await page.getByRole('checkbox').all()) await box.uncheck()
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
  console.log(`Google permission journeys passed. Screenshots: ${screenshots}`)
} catch (error) {
  console.error(await page.locator('body').innerText())
  throw error
} finally {
  await context.close()
  await browser.close()
  await stopProcess(admin)
}
