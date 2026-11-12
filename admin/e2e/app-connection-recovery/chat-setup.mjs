import assert from 'node:assert/strict'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

// No screenshots: this candidate's evidence budget is zero.
await assertFreshServersAvailable()
const admin = await startAdmin()
assert.ok((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'))
const browser = await launchBrowser()
try {
  for (const width of [390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 844 } })
    await context.addInitScript(() => { window.open = () => null })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(`${ADMIN_URL}/e2e/app-connection-recovery/index.html?setup=1`)
    const signIn = page.getByRole('button', { name: 'Sign in', exact: true })
    await signIn.click()
    const blocked = page.getByTestId('app-setup-popup-blocked')
    await blocked.waitFor()
    assert.match(await blocked.getByRole('link').getAttribute('href'), /^https:\/\/provider\.example\.test\//)
    // Reload discards the URL, but keeps this same request's authenticated status and recovery actions.
    await page.reload()
    await page.getByRole('button', { name: 'Try again' }).click()
    await blocked.waitFor()
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await signIn.waitFor()
    assert.equal(await blocked.count(), 0)
    await signIn.click()
    await blocked.waitFor()
    await page.evaluate(() => window.__appRecoveryFixture.finish(true))
    await page.getByRole('button', { name: 'Try again' }).click()
    await blocked.waitFor()
    await page.evaluate(() => window.__appRecoveryFixture.finish())
    await page.getByText('Connected', { exact: true }).waitFor()
    assert.equal(await signIn.count(), 0)
    assert.equal(await blocked.count(), 0)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log('Chat setup: blocked popup, reload, retry, cancel, denial and completion passed; no screenshots.')
} finally {
  await browser.close()
  await stopProcess(admin)
}
