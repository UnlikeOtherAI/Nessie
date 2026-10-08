import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const evidence = resolve(process.env.NESSIE_APP_AUTH_EVIDENCE
  ?? 'e2e/screenshots/app-auth-recovery')
await mkdir(evidence, { recursive: true })
await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => { errors.push(error.message) })

  await page.goto(`${ADMIN_URL}/e2e/app-connect-scope/index.html`)
  try {
    await page.getByRole('heading', { name: 'Review connection to KiloTalk fixture' })
      .waitFor({ timeout: 120_000 })
  } catch (error) {
    await page.screenshot({ fullPage: true, path: resolve(evidence, 'fixture-load-failed.png') })
    throw new Error(`Connect fixture failed: ${errors.join(' | ')}; body: ${
      (await page.locator('body').innerText()).slice(0, 500)}`, { cause: error })
  }
  await page.evaluate(() => { window.__appConnectScopeFixture.failConnectCode = 'SERVER_ACCESS_DENIED' })
  await page.getByTestId('app-connect-confirm').click()
  await page.getByText('The app refused access. Check this account’s permissions, then try again.').waitFor()
  assert.equal(await page.getByText('We couldn’t reach the server listed for KiloTalk fixture.').count(), 0)
  await page.screenshot({ fullPage: true, path: resolve(evidence, 'provider-access-denied.png') })
  await page.getByRole('dialog').locator('.create-channel-header button').click()
  await page.getByRole('button', { name: 'Reconnect', exact: true }).click()
  await page.getByRole('heading', { name: 'Reconnect KiloTalk fixture' }).waitFor()
  await page.waitForFunction(
    () => window.__appConnectScopeFixture.calls.some((call) => call.path.endsWith('/reconnect')),
  )
  await page.screenshot({ fullPage: true, path: resolve(evidence, 'recovery-entry.png') })
  await page.getByRole('button', { name: 'Add the key' }).click()
  await page.getByRole('heading', { name: 'Add an API key' }).waitFor()
  const keyField = page.getByRole('textbox', { name: 'API key or token' })
  assert.equal(await keyField.getAttribute('type'), 'password')
  await keyField.fill('fixture-key-only')
  await page.getByRole('button', { name: 'Save key' }).click()
  await page.waitForFunction(
    () => window.__appConnectScopeFixture.calls.some((call) => call.path.endsWith('/secret')),
  )
  await page.getByText('KiloTalk fixture is connected and ready to use.').waitFor()
  assert.equal((await page.locator('body').innerText()).includes('fixture-key-only'), false)
  await page.screenshot({ fullPage: true, path: resolve(evidence, 'recovery-connected.png') })

  await page.goto(`${ADMIN_URL}/e2e/deepcrm-tools/index.html?scenario=app&connect=true`)
  const review = page.getByRole('heading', { name: 'Review connection to DeepCRM' })
  await review.waitFor()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await review.waitFor({ state: 'hidden' })
  await page.waitForTimeout(250)
  assert.equal(await review.count(), 0, 'Cancel must not replay the consumed Connect intent')
  await page.screenshot({ fullPage: true, path: resolve(evidence, 'cancel-stays-closed.png') })

  await page.goto(`${ADMIN_URL}/e2e/app-auth-recovery/oauth.html`)
  await context.route('https://provider.example.test/**', (route) => route.fulfill({
    body: '<html><body>Fixture provider only</body></html>', contentType: 'text/html',
  }))
  assert.equal(await page.getByRole('link', { name: 'Open sign-in ↗' }).count(), 0)
  await page.getByRole('button', { name: 'Reconnect Sentry fixture' }).click()
  const signIn = page.getByRole('link', { name: 'Open sign-in ↗' })
  await signIn.waitFor()
  assert.equal(await signIn.getAttribute('href'), 'https://provider.example.test/authorize?state=fixture-only')
  assert.equal(await signIn.getAttribute('target'), '_blank')
  assert.equal(await signIn.getAttribute('rel'), 'noopener noreferrer')
  await page.screenshot({ fullPage: true, path: resolve(evidence, 'oauth-waiting-desktop.png') })
  await page.getByRole('alert').getByText(/Connection cancel(l)?ed\. Nothing was connected/).waitFor()
  await signIn.waitFor()
  assert.equal(await page.locator('body').innerText().then((text) => text.includes('fixture-only')), false)
  await page.screenshot({ fullPage: true, path: resolve(evidence, 'oauth-closed-desktop.png') })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ fullPage: true, path: resolve(evidence, 'oauth-closed-phone.png') })
  assert.equal(context.pages().length, 1, 'no provider tab before the person clicks the link')
  const readsBefore = await page.evaluate(() => window.__oauthRecoveryFixture.calls.length)
  const popupPending = page.waitForEvent('popup')
  await signIn.click()
  const providerTab = await popupPending
  await providerTab.close()
  await page.evaluate(() => window.__oauthRecoveryFixture.grant())
  await page.getByText('Same account connected').waitFor()
  await signIn.waitFor({ state: 'detached' })
  assert.ok((await page.evaluate(() => window.__oauthRecoveryFixture.calls.length)) > readsBefore)
  await page.screenshot({ fullPage: true, path: resolve(evidence, 'oauth-recovered-phone.png') })
  assert.deepEqual(errors, [])
  await context.close()
  console.log(`App auth recovery visual proof passed; screenshots: ${evidence}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
