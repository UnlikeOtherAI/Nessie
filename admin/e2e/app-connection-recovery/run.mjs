import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const capture = process.argv.includes('--capture')
const evidence = resolve(process.env.NESSIE_RECOVERY_EVIDENCE ?? '/tmp/nessie-connector-recovery-evidence')
if (capture) await mkdir(evidence, { recursive: true })
await assertFreshServersAvailable()
const admin = await startAdmin()
const html = await (await fetch(ADMIN_URL)).text()
assert.ok(html.includes('@vite/client'), 'verify this checkout’s hot-reload server')
const browser = await launchBrowser()
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const page = await context.newPage()
  const screenshot = async options => { if (capture) await page.screenshot(options) }
  const errors = []
  page.on('pageerror', (error) => { errors.push(error.message); console.error(error.message) })
  page.on('response', async (response) => { if (response.status() >= 500) console.error(response.url(), (await response.text()).slice(0, 3000)) })
  page.on('console', (message) => { if (message.type() === 'error') console.error(message.text()) })
  await page.goto(`${ADMIN_URL}/e2e/app-connection-recovery/index.html`)
  try { await page.getByRole('button', { name: 'Reconnect Linear' }).waitFor() } catch (error) {
    console.error(await page.locator('body').innerText()); await screenshot({ path: resolve(evidence, 'failed-load.png') }); throw error
  }
  await page.getByTestId('app-recovery-status').waitFor()
  assert.match(await page.getByTestId('app-recovery-status').innerText(), /3/)
  assert.equal(await page.evaluate(() => window.__appRecoveryFixture.calls.length), 0)
  await screenshot({ path: resolve(evidence, 'phone-reconnect.png'), fullPage: true })
  await page.getByRole('button', { name: 'Reconnect Linear' }).click()
  const key = page.getByLabel('API key or token')
  await key.waitFor()
  assert.equal(await key.getAttribute('type'), 'password')
  await page.evaluate(() => { window.__appRecoveryFixture.failSecret = true })
  await key.fill('evaluation-only-key')
  await page.getByRole('button', { name: 'Save key' }).click()
  await page.getByRole('alert').waitFor()
  assert.equal(await key.inputValue(), '')
  assert.equal(await page.getByRole('button', { name: 'Resume and catch up' }).count(), 0)
  await page.evaluate(() => { window.__appRecoveryFixture.failSecret = false })
  await key.fill('replacement-evaluation-key')
  await page.getByRole('button', { name: 'Save key' }).click()
  const resume = page.getByRole('button', { name: 'Resume and catch up' })
  await resume.waitFor()
  assert.equal(await page.evaluate(() => window.__appRecoveryFixture.calls.filter((path) => path.endsWith('/resume')).length), 0)
  await screenshot({ path: resolve(evidence, 'phone-ready-to-resume.png'), fullPage: true })
  await page.evaluate(() => { window.__appRecoveryFixture.failResume = true })
  await resume.click()
  await page.getByRole('alert').waitFor()
  await resume.waitFor()
  assert.match(await page.getByTestId('app-recovery-status').innerText(), /3/)
  await screenshot({ path: resolve(evidence, 'phone-resume-failed.png'), fullPage: true })
  await page.evaluate(() => { window.__appRecoveryFixture.failResume = false })
  await resume.click()
  await page.getByText('Routines resumed. One catch-up has been queued for each.').waitFor()
  assert.equal(await resume.count(), 0)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
  await screenshot({ path: resolve(evidence, 'phone-resumed.png'), fullPage: true })
  await page.setViewportSize({ width: 1280, height: 800 })
  await screenshot({ path: resolve(evidence, 'desktop-resumed.png'), fullPage: true })
  await page.evaluate(() => window.__appRecoveryFixture.showOAuthProbeFailure())
  await page.getByText('Sign-in required').waitFor()
  await page.getByText('Sign-in finished, but Data Parrot could not verify the connection. Check the account’s setup and permissions with the provider, then try again.').waitFor()
  assert.equal(await page.getByText('The connection did not finish.').count(), 0)
  assert.equal(await page.getByText('No sign-in required').count(), 0)
  await screenshot({ path: resolve(evidence, 'desktop-oauth-probe-failed.png'), fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
  await screenshot({ path: resolve(evidence, 'phone-oauth-probe-failed.png'), fullPage: true })
  assert.deepEqual(errors, [])
  console.log(`Connection recovery flow passed; ${capture ? `screenshots: ${evidence}` : 'no screenshots captured'}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
