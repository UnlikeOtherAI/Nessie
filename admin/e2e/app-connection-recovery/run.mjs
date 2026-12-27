import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const evidence = resolve(process.env.NESSIE_RECOVERY_EVIDENCE ?? '/tmp/nessie-connector-recovery-evidence')
await mkdir(evidence, { recursive: true })
await assertFreshServersAvailable()
const admin = await startAdmin()
const html = await (await fetch(ADMIN_URL)).text()
assert.ok(html.includes('@vite/client'), 'verify this checkout’s hot-reload server')
const browser = await launchBrowser()
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => { errors.push(error.message); console.error(error.message) })
  page.on('response', async (response) => { if (response.status() >= 500) console.error(response.url(), (await response.text()).slice(0, 3000)) })
  page.on('console', (message) => { if (message.type() === 'error') console.error(message.text()) })
  await page.goto(`${ADMIN_URL}/e2e/app-connection-recovery/index.html`)
  try { await page.getByRole('button', { name: 'Reconnect Linear' }).waitFor() } catch (error) {
    console.error(await page.locator('body').innerText()); await page.screenshot({ path: resolve(evidence, 'failed-load.png') }); throw error
  }
  await page.getByTestId('app-recovery-status').waitFor()
  assert.doesNotMatch(await page.locator('main').innerText(), /child\.appSetup\./)
  assert.equal(await page.evaluate(() => localStorage.getItem('nessie.admin.token') === null), true)
  assert.match(await page.getByTestId('app-recovery-status').innerText(), /3/)
  assert.equal(await page.evaluate(() => window.__appRecoveryFixture.calls.length), 0)
  await page.screenshot({ path: resolve(evidence, 'phone-reconnect.png'), fullPage: true })
  await page.getByRole('button', { name: 'Reconnect Linear' }).click()
  const key = page.getByTestId('app-setup-key-form').getByLabel('API key or token')
  await key.waitFor()
  assert.equal(await key.getAttribute('type'), 'password')
  await page.evaluate(() => { window.__appRecoveryFixture.failSecret = true })
  await key.fill('evaluation-only-key')
  await page.getByRole('button', { name: 'Save and verify key' }).click()
  await page.getByRole('alert').waitFor()
  assert.equal(await key.inputValue(), '')
  assert.equal(await page.getByRole('button', { name: 'Resume and catch up' }).count(), 0)
  await page.evaluate(() => { window.__appRecoveryFixture.failSecret = false })
  await key.fill('replacement-evaluation-key')
  await page.getByRole('button', { name: 'Save and verify key' }).click()
  const resume = page.getByRole('button', { name: 'Resume and catch up' })
  await resume.waitFor()
  assert.equal(await page.evaluate(() => window.__appRecoveryFixture.calls.filter((path) => path.endsWith('/resume')).length), 0)
  await page.screenshot({ path: resolve(evidence, 'phone-ready-to-resume.png'), fullPage: true })
  await page.evaluate(() => { window.__appRecoveryFixture.failResume = true })
  await resume.click()
  await page.getByRole('alert').waitFor()
  await resume.waitFor()
  assert.match(await page.getByTestId('app-recovery-status').innerText(), /3/)
  await page.screenshot({ path: resolve(evidence, 'phone-resume-failed.png'), fullPage: true })
  await page.evaluate(() => {
    window.__appRecoveryFixture.failResume = false
    window.__appRecoveryFixture.holdResumeRead = true
    window.__appRecoveryFixture.failNextResumeRead = true
  })
  await resume.click()
  await page.waitForFunction(() => Boolean(window.__appRecoveryFixture.releaseRead))
  await resume.waitFor()
  assert.equal(await resume.isDisabled(), true, 'a slow read cannot offer the previous Resume again')
  await page.evaluate(() => window.__appRecoveryFixture.releaseRead())
  const unavailable = page.getByTestId('app-setup-unavailable')
  await unavailable.getByText('App connection details are unavailable.').waitFor()
  assert.equal(await resume.count(), 0)
  const calls = await page.evaluate(() => window.__appRecoveryFixture.calls)
  assert.equal(calls.filter((path) => path.endsWith('/resume')).length, 2, 'one refused and one accepted resume')
  await unavailable.getByRole('button', { name: 'Try again' }).click()
  await page.getByText('Routines resumed. One catch-up has been queued for each.').waitFor()
  assert.deepEqual(await page.evaluate(() => window.__appRecoveryFixture.calls), calls, 'retry only reads the card')
  assert.equal(await resume.count(), 0)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
  await page.screenshot({ path: resolve(evidence, 'phone-resumed.png'), fullPage: true })
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.screenshot({ path: resolve(evidence, 'desktop-resumed.png'), fullPage: true })
  await page.evaluate(() => window.__appRecoveryFixture.showOAuthProbeFailure())
  await page.getByText('Sign-in required').waitFor()
  await page.getByText('Sign-in finished, but Data Parrot could not verify the connection. Check the account’s setup and permissions with the provider, then try again.').waitFor()
  assert.equal(await page.getByText('The connection did not finish.').count(), 0)
  assert.equal(await page.getByText('No sign-in required').count(), 0)
  await page.screenshot({ path: resolve(evidence, 'desktop-oauth-probe-failed.png'), fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
  await page.screenshot({ path: resolve(evidence, 'phone-oauth-probe-failed.png'), fullPage: true })
  assert.deepEqual(errors, [])
  console.log(`Connection recovery flow passed; screenshots: ${evidence}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
