import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { GOOGLE_CAPABILITIES } from '@nessie/schemas/google-capabilities'
import { ADMIN_URL } from '../navigation/lib/config.mjs'

const authorizationUrl = 'https://accounts.google.com/o/oauth2/v2/auth?state=fixture'

export const installGoogleFixtureSession = async context => {
  await context.addInitScript(() => localStorage.setItem('nessie.admin.token', 'google-permissions-fixture'))
  await context.route('**/api/auth/me', (route) => route.fulfill({ json: { data: {
    auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local' },
    context: { bootstrapMode: false, channelId: null, organizationId: 'demo', projectId: null, teamId: 'design' },
    session: { issuedAt: '2026-10-12T00:00:00Z', sessionId: 'session' },
    user: { id: 'alex', displayName: 'Alex', email: 'alex@example.test', roleIds: ['member'] },
  } } }))
}

export const runNativeConversationReturn = async ({ browser, html }) => {
  for (const platform of ['ios', 'android']) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, locale: 'en-GB' })
    try {
      await installGoogleFixtureSession(context)
      await context.addInitScript((platform) => {
        window.__nessieNativeAdminOrigin = location.origin
        window.__nessieNativeShell = { app: 'nessie', consentReturn: true, platform }
        window.ReactNativeWebView = { postMessage: (value) => {
          const message = JSON.parse(value)
          if (message.type === 'nessie:external-auth') sessionStorage.setItem('fixture-launch', value)
        } }
      }, platform)
      await context.route(/\/(?:chat|settings)\//, (route) => route.request().isNavigationRequest()
        ? route.fulfill({ body: html, contentType: 'text/html' }) : route.continue())
      const page = await context.newPage()
      page.setDefaultTimeout(30_000)
      const session = page.waitForResponse('**/api/auth/me')
      await page.goto(`${ADMIN_URL}/chat/google-cards?message=original`, { waitUntil: 'domcontentloaded' })
      await session
      await page.getByRole('link', { name: 'Connect Google' }).click()
      await page.getByRole('button', { name: 'Grant all permissions' }).click()
      const launched = () => page.evaluate(() => JSON.parse(sessionStorage.getItem('fixture-launch')))
      await page.waitForFunction(() => sessionStorage.getItem('fixture-launch'))
      const initial = await launched()
      const request = await page.evaluate(() => JSON.parse(sessionStorage.getItem('google-fixture-request')))
      assert.deepEqual(request.nativeReturn, {
        app: 'nessie', transport: platform === 'ios' ? 'session' : 'browser', state: initial.state,
      })
      assert.equal(initial.url, authorizationUrl)
      assert.equal(initial.callbackUrl, 'nessie://consent/callback')
      const deliver = (url) => page.evaluate((url) => window.__nessieExternalAuthCallback(url), url)
      await deliver(`${initial.callbackUrl}?connected=microsoft&state=${initial.state}`)
      assert.ok(page.url().endsWith('/settings/google'))
      await deliver(`${initial.callbackUrl}?error=access_denied&state=${initial.state}`)
      await page.waitForURL('**/settings/google')
      await page.getByText('Connection was not completed.', { exact: true }).waitFor()
      await page.getByRole('button', { name: 'Grant all permissions' }).click()
      await page.waitForFunction((state) =>
        JSON.parse(sessionStorage.getItem('fixture-launch')).state !== state, initial.state)
      const retry = await launched()
      // The WebView can be restarted by the OS while the browser is open.
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.waitForFunction(() => typeof window.__nessieExternalAuthCallback === 'function')
      await deliver(`${retry.callbackUrl}?connected=google&state=${retry.state}`)
      await page.waitForURL('**/chat/google-cards?message=original')
      await page.getByRole('link', { name: 'Connect Google' }).waitFor()
      await deliver(`${retry.callbackUrl}?error=access_denied&state=${retry.state}`)
      assert.ok(page.url().endsWith('/chat/google-cards?message=original'))
      console.log(`Google ${platform} consent returned to the conversation after cancelling, retrying and reloading.`)
    } finally {
      await context.close()
    }
  }
}

/** Real Google surfaces with the installed shell's bridge and foreground contract. */
export const runNativeGoogleJourneys = async ({ browser, html, screenshots }) => {
  for (const [device, viewport] of [
    ['iphone', { width: 390, height: 844 }],
    ['ipad', { width: 1024, height: 1366 }],
  ]) {
    const context = await browser.newContext({ viewport, hasTouch: true, locale: 'en-GB' })
    const errors = []
    await installGoogleFixtureSession(context)
    await context.addInitScript(() => {
      window.ReactNativeWebView = { postMessage: (value) => {
        const message = JSON.parse(value)
        if (message.type !== 'nessie:connector-authorization') return
        const messages = JSON.parse(sessionStorage.getItem('google-fixture-authorizations') ?? '[]')
        sessionStorage.setItem('google-fixture-authorizations', JSON.stringify([...messages, message]))
      } }
    })
    await context.route('**/settings/**', (route) => route.request().isNavigationRequest()
      ? route.fulfill({ body: html, contentType: 'text/html' }) : route.continue())
    const page = await context.newPage()
    page.setDefaultTimeout(60000)
    page.setDefaultNavigationTimeout(180000)
    page.on('pageerror', (error) => errors.push(error.message))
    const request = () => page.evaluate(() => JSON.parse(sessionStorage.getItem('google-fixture-request')))
    const returned = () => page.evaluate(() => window.dispatchEvent(
      new CustomEvent('nessie:native-app-foreground', { detail: true }),
    ))
    const opened = async (count, path) => {
      await page.waitForFunction((expected) =>
        JSON.parse(sessionStorage.getItem('google-fixture-authorizations') ?? '[]').length === expected, count)
      const messages = await page.evaluate(() => JSON.parse(sessionStorage.getItem('google-fixture-authorizations')))
      assert.deepEqual(messages.at(-1), { authorizationUrl, type: 'nessie:connector-authorization' })
      assert.equal(new URL(page.url()).pathname, path)
    }
    try {
      await page.goto(`${ADMIN_URL}/settings/google`)
      await page.getByRole('button', { name: 'Grant all permissions' }).click()
      await opened(1, '/settings/google')
      assert.deepEqual((await request()).capabilities, GOOGLE_CAPABILITIES.map(({ id }) => id))
      // Dismissing the provider returns to the picker without inventing an account.
      const reads = await page.evaluate(() => Number(sessionStorage.getItem('google-fixture-account-reads')))
      await returned()
      await page.waitForFunction((before) => Number(sessionStorage.getItem('google-fixture-account-reads')) > before, reads)
      assert.equal(await page.getByText('alex@example.com', { exact: true }).count(), 0)
      await page.getByRole('button', { name: 'Grant all permissions' }).waitFor()
      for (const box of await page.getByRole('switch').all()) await box.uncheck()
      await page.getByLabel('Read your calendar', { exact: false }).check()
      await page.screenshot({ path: resolve(screenshots, `google-ios-${device}-picker.png`), fullPage: true })
      await page.getByRole('button', { name: 'Grant selected permissions' }).click()
      await opened(2, '/settings/google')
      assert.deepEqual((await request()).capabilities, ['calendar.read'])
      await page.evaluate(() => {
        sessionStorage.setItem('google-fixture-connected', '1')
        sessionStorage.setItem('google-fixture-granted', JSON.stringify(['calendar.read']))
      })
      await returned()
      await page.getByText('alex@example.com', { exact: true }).click()
      await page.waitForURL('**/settings/google/comms:google-fixture')
      const permissions = page.locator('[data-testid="connection-permissions"]')
      const calendar = permissions.getByRole('listitem').filter({ hasText: 'Read your calendar' })
      await calendar.getByRole('button', { name: 'Block', exact: true }).waitFor()
      await page.getByRole('button', { name: 'Grant all permissions' }).click()
      await opened(3, '/settings/google/comms:google-fixture')
      assert.equal((await request()).connectionId, 'google-fixture')
      const declined = permissions.getByRole('listitem').filter({ has: page.getByRole('button', { name: 'Ask again', exact: true }) })
      await declined.getByRole('button', { name: 'Ask again', exact: true }).click()
      await opened(4, '/settings/google/comms:google-fixture')
      assert.deepEqual((await request()).capabilities, ['calendar.write'])
      // A return without a provider grant keeps the permission declined.
      await returned()
      await declined.getByRole('button', { name: 'Ask again', exact: true }).waitFor()
      await page.evaluate(() => sessionStorage.setItem('google-fixture-granted', JSON.stringify(['calendar.read', 'calendar.write'])))
      await returned()
      await permissions.getByRole('listitem').filter({ hasText: 'Manage calendar events' })
        .getByRole('button', { name: 'Block', exact: true }).waitFor()
      await page.getByRole('button', { name: 'Unblock', exact: true }).waitFor()
      const grant = permissions.getByRole('button', { name: 'Grant', exact: true }).first()
      await grant.click()
      await opened(5, '/settings/google/comms:google-fixture')
      assert.equal((await request()).connectionId, 'google-fixture')
      assert.equal((await request()).capabilities.length, 1)
      await page.screenshot({ path: resolve(screenshots, `google-ios-${device}-permissions.png`), fullPage: true })
      await page.evaluate(() => sessionStorage.setItem('google-fixture-reauthorize', '1'))
      await returned()
      await page.getByRole('button', { name: 'Sign in to Google again', exact: true }).click()
      await opened(6, '/settings/google/comms:google-fixture')
      assert.equal((await request()).connectionId, 'google-fixture')
      await page.evaluate(() => sessionStorage.setItem('google-fixture-start-error', '1'))
      await page.getByRole('button', { name: 'Grant all permissions' }).click()
      await permissions.getByText('Could not start the permission request. Please try again.').waitFor()
      await opened(6, '/settings/google/comms:google-fixture')
      assert.deepEqual(errors, [])
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      console.log(`Google native ${device} consent and return journeys passed.`)
    } catch (error) {
      console.error(await page.locator('body').innerText())
      throw error
    } finally {
      await context.close()
    }
  }
}
