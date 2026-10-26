import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const before = process.env.OWN_CLIENT_BASELINE === '1'
const phase = before ? 'before' : 'after'
const output = process.env.OWN_CLIENT_EVIDENCE_DIR
assert.ok(output, 'Set OWN_CLIENT_EVIDENCE_DIR to an external durable folder')
await mkdir(output, { recursive: true })
const sourceRevision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim()
const server = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
const captures = []
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } })
    const page = await context.newPage()
    page.setDefaultTimeout(20_000)
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    const capture = async (state, target = page) => {
      await target.waitForTimeout(250)
      const file = `${phase}-${width}-${state}.png`
      await target.screenshot({ path: resolve(output, file), fullPage: true, animations: 'disabled' })
      captures.push({ width, state, file })
      console.log(`Captured ${phase} ${width} ${state}`)
    }
    const load = async (extra = '') => {
      await page.goto(`${ADMIN_URL}/e2e/app-own-client/index.html?${before ? 'before&' : ''}${extra}`)
      await page.getByRole('heading', { name: 'Research CRM', exact: true }).waitFor()
    }
    const review = async () => {
      await page.getByRole('button', { name: 'Connect another account', exact: true }).click()
      await page.getByTestId('app-connect-confirm').waitFor()
    }
    const confirm = () => page.getByTestId('app-connect-confirm').click()
    const fill = async () => {
      await page.getByRole('textbox', { name: 'Client ID', exact: true }).fill('synthetic-client')
      await page.getByLabel('Client secret', { exact: true }).fill('synthetic-client-secret')
    }
    const save = () => page.getByTestId('app-setup-own-app').getByRole('button').click()
    const configured = async () => {
      await load()
      await page.evaluate(() => { window.__ownClientFixture.configured = true })
      await review()
      const pending = page.waitForEvent('popup')
      await confirm()
      const popup = await pending
      await popup.setViewportSize({ width, height: 900 })
      await popup.getByRole('button', { name: 'Allow', exact: true }).waitFor()
      return popup
    }

    await load()
    await capture('account-home')
    await review()
    await capture('review')
    await page.evaluate(() => { window.__ownClientFixture.holdConnect = true })
    await confirm()
    await page.getByText('Checking the server…', { exact: true }).waitFor()
    await capture('checking')
    await page.evaluate(() => { window.__ownClientFixture.releaseConnect() })
    if (before) {
      await page.getByRole('alert').waitFor()
      await capture('registration-required')
    } else {
      await page.getByTestId('app-connect-client').waitFor()
      await capture('client-setup')
      await save()
      await page.getByText('Required', { exact: true }).first().waitFor()
      await capture('client-validation')
      await fill()
      assert.equal(await page.getByLabel('Client secret', { exact: true }).getAttribute('type'), 'password')
      await capture('client-masked')
      await page.evaluate(() => { window.__ownClientFixture.holdSave = true; window.__ownClientFixture.failSave = true })
      await save()
      await page.getByTestId('app-setup-own-app').getByRole('button', { name: /Saving/ }).waitFor()
      await capture('client-saving')
      await page.evaluate(() => { window.__ownClientFixture.releaseSave() })
      await page.getByRole('alert').waitFor()
      await capture('client-save-error')
      await page.getByRole('button', { name: 'Change client details', exact: true }).click()
      await fill()
      await page.evaluate(() => { window.__ownClientFixture.holdSave = false; window.__ownClientFixture.failSave = false })
      const pending = page.waitForEvent('popup')
      await save()
      const popup = await pending
      await popup.setViewportSize({ width, height: 900 })
      await popup.getByRole('button', { name: 'Allow', exact: true }).waitFor()
      await capture('authorization')
      await capture('provider-consent', popup)
      await popup.getByRole('button', { name: 'Decline', exact: true }).click()
      await page.getByRole('alert').waitFor()
      await capture('authorization-error')
      await page.getByRole('button', { name: 'Change client details', exact: true }).click()
      assert.equal(await page.getByLabel('Client secret', { exact: true }).inputValue(), '')
      assert.equal(await page.evaluate(() => window.__ownClientFixture.secretsInCache()), false)
      assert.equal(await page.evaluate(() => window.__ownClientFixture.calls
        .filter(call => call.path.endsWith('/oauth-client')).every(call => call.hasSecret)), true)
    }
    // Existing authorization states have matching baseline evidence with a
    // preconfigured synthetic client. The broken missing-client base cannot reach them itself.
    const popup = await configured()
    if (before) { await capture('authorization'); await capture('provider-consent', popup) }
    await popup.close()
    await page.getByRole('alert').waitFor()
    await capture('authorization-cancelled')
    const accepted = await configured()
    await page.evaluate(() => { window.__ownClientFixture.holdVerify = true })
    await accepted.getByRole('button', { name: 'Allow', exact: true }).click()
    await page.getByText('Loading what it can do…', { exact: true }).waitFor()
    await capture('verifying')
    await page.evaluate(() => { window.__ownClientFixture.holdVerify = false; window.__ownClientFixture.releaseVerify() })
    await page.getByRole('button', { name: 'Done', exact: true }).waitFor()
    await capture('connected')
    await page.getByRole('button', { name: 'Done', exact: true }).click()
    await capture('connected-account')
    await load()
    await page.evaluate(() => { window.__ownClientFixture.refuse = true })
    await review(); await confirm()
    await page.getByRole('alert').waitFor()
    await capture('permission-error')
    await load('card')
    await page.getByTestId('app-setup-own-app').waitFor()
    await capture('card-client')
    await save()
    await page.getByText('Required', { exact: true }).first().waitFor()
    await capture('card-validation')
    await fill(); await save()
    await page.getByTestId('app-setup-own-app').getByRole('button', { name: /Saving/ }).waitFor()
    await capture('card-saving')
    assert.deepEqual(errors, [])
    await context.close()
  }
  await writeFile(resolve(output, `${phase}-manifest.json`), JSON.stringify({ sourceRevision,
    baseRevision: 'f13147866ca7fda378e30295845251fc66817d1a', phase, captures,
    baselineAuthorization: 'Existing preconfigured-client renderer; missing-client baseline stops at registration-required.',
  }, null, 2))
} finally {
  await browser.close()
  await stopProcess(server)
}
