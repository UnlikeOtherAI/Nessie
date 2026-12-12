import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

assert(process.env.NAV_E2E_HEADED !== '1', 'Team Danger verification runs headless')
const output = path.resolve(process.env.TEAM_DANGER_SCREENSHOTS
  ?? path.join(os.homedir(), '.nessie/testing/team-danger'))
const root = path.resolve(import.meta.dirname, '../../..')
assert(output !== root && !output.startsWith(root + path.sep), 'Screenshots must be outside the checkout')
await mkdir(output, { recursive: true })
process.env.NESSIE_UI_CATALOG_E2E_FIXTURE = '1'
const server = await startAdmin({ reuseExisting: false, env: { VITE_NESSIE_TEAM_DANGER_FIXTURE: '1' } })
let browser
const errors = []
const languages = process.env.TEAM_DANGER_LANGUAGES?.split(',') ?? ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']
let activePage
try {
  assert((await (await fetch(ADMIN_URL)).text()).includes('/@vite/client'), 'Expected this checkout’s Vite server')
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, locale: 'en-GB',
      reducedMotion: 'reduce', hasTouch: width === 390 })
    activePage = page
    page.on('pageerror', (error) => { errors.push(String(error)); console.error(String(error)) })
    page.on('console', (message) => { if (message.type() === 'error') console.error(message.text()) })
    page.on('requestfailed', (request) => console.error(`${request.url()}: ${request.failure()?.errorText}`))
    const open = async (state = 'ready', language = 'en-GB') => {
      await page.goto(`${ADMIN_URL}/e2e/team-danger/index.html?state=${state}&language=${language}`)
      try { await page.locator('a[href="/admin/advanced/tools?source=danger"]').click({ timeout: 60_000 }) } catch (error) {
        await page.screenshot({ path: path.join(output, `blocked-${width}.png`), fullPage: true })
        console.error((await page.locator('body').innerText()).slice(0, 2000))
        console.error(server.output().slice(-3000))
        throw error
      }
      await page.getByTestId('team-danger-delete').waitFor()
    }
    const screenshot = async (state) => {
      if (process.env.TEAM_DANGER_CAPTURE_SCREENSHOTS === '0') return
      await page.waitForFunction(() => document.documentElement.dataset.appearance === 'ready'
        && document.documentElement.dataset.theme === 'daylight')
      return page.screenshot({ path: path.join(output, `${state}-${width}.png`),
        fullPage: true, animations: 'disabled' })
    }
    const calls = () => page.evaluate(() => window.teamDangerFixture.calls)
    await open()
    await screenshot('danger')
    await page.getByRole('button', { name: 'Delete team', exact: true }).click()
    await page.getByRole('dialog', { name: 'Are you sure?', exact: true }).waitFor()
    await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'confirm-dialog-cancel')
    await screenshot('first-confirmation')
    assert.equal(await calls(), 0)
    await page.getByRole('button', { name: 'Keep team' }).click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    assert.equal(await calls(), 0)
    await page.getByRole('button', { name: 'Delete team', exact: true }).click()
    await page.getByRole('button', { name: 'Yes, continue' }).dblclick({ delay: 50 })
    await page.getByRole('dialog', { name: 'Are you really really sure?!', exact: true }).waitFor()
    assert.equal(await calls(), 0, 'A double-click on the first Yes must not submit the archive')
    assert.equal(await page.evaluate(() => window.getSelection()?.toString()), '')
    await page.waitForFunction(() => !document.querySelector('[data-testid="confirm-dialog-confirm"]')?.disabled)
    await screenshot('final-confirmation')
    assert.equal(await calls(), 0)
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    assert.equal(await calls(), 0)
    await page.getByRole('button', { name: 'Delete team', exact: true }).click()
    await page.getByRole('button', { name: 'Yes, continue' }).click()
    await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'confirm-dialog-cancel')
    await page.getByRole('button', { name: 'Yes, delete team' }).click()
    await page.getByRole('heading', { name: 'Design Studio is archived' }).waitFor()
    assert.equal(await calls(), 1)
    await screenshot('archived')
    await page.getByRole('button', { name: 'Continue to sign in' }).click()
    assert.equal(await page.evaluate(() => window.teamDangerFixture.continued), true)
    await open('failed')
    await page.getByRole('button', { name: 'Delete team', exact: true }).click()
    await page.getByRole('button', { name: 'Yes, continue' }).click()
    await page.getByRole('button', { name: 'Yes, delete team' }).click()
    await page.getByRole('alert').waitFor()
    await screenshot('refused')
    assert.equal(await page.getByRole('heading', { name: 'Design Studio is archived' }).count(), 0)
    await page.getByRole('button', { name: 'Keep team' }).click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    await page.getByTestId('team-danger-delete').click()
    await page.getByTestId('confirm-dialog-confirm').click()
    await page.getByTestId('confirm-dialog-confirm').click()
    await page.getByRole('alert').waitFor()
    assert.equal(await calls(), 2)
    assert.equal(await page.evaluate(() => new Set(window.teamDangerFixture.requestIds).size), 1,
      'A retry after an uncertain result must keep the same idempotency key')
    await open('pending')
    await page.getByRole('button', { name: 'Delete team', exact: true }).click()
    await page.getByRole('button', { name: 'Yes, continue' }).click()
    await page.getByRole('button', { name: 'Yes, delete team' }).click()
    await page.getByRole('button', { name: 'Stopping billing and access…' }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Keep team' }).isDisabled(), true)
    assert.equal(await page.getByRole('button', { name: 'Close', exact: true }).isDisabled(), true)
    assert.equal(await calls(), 1)
    await page.keyboard.press('Escape')
    assert.equal(await page.getByRole('dialog').count(), 1)
    await screenshot('pending')
    await page.evaluate(() => window.teamDangerFixture.release())
    await page.getByRole('heading', { name: 'Design Studio is archived' }).waitFor()
    assert.equal(await calls(), 1)
    for (const language of languages.filter(language => language !== 'en-GB')) {
      await open('ready', language)
      await screenshot(`danger-${language}`)
      await page.getByTestId('team-danger-delete').click()
      await screenshot(`first-confirmation-${language}`)
      await page.getByTestId('confirm-dialog-confirm').click()
      await page.waitForFunction(() => !document.querySelector('[data-testid="confirm-dialog-confirm"]')?.disabled)
      await screenshot(`final-confirmation-${language}`)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      const button = await page.getByTestId('confirm-dialog-confirm').boundingBox()
      assert(button && button.x >= 0 && button.x + button.width <= width
        && button.y >= 0 && button.y + button.height <= 900, 'Final action must remain reachable')
      const fits = await page.getByRole('dialog').evaluate((dialog) => {
        const panel = dialog.getBoundingClientRect()
        const style = getComputedStyle(dialog)
        const left = panel.left + parseFloat(style.paddingLeft)
        const right = panel.right - parseFloat(style.paddingRight)
        return [...dialog.querySelectorAll('[data-testid^="confirm-dialog-"]')].every((action) => {
          const bounds = action.getBoundingClientRect()
          return bounds.left >= left - 1 && bounds.right <= right + 1
        })
      })
      assert(fits, `${language}: translated actions must fit inside the dialog content`)
    }
    for (const language of languages) for (const state of [
      'ready', 'pending', 'failed', ...(language === 'en-GB' ? ['receipt-failed'] : []),
    ]) {
      console.log(`Checking signed-out receipt: ${width}px, ${language}, ${state}`)
      const copy = JSON.parse(readFileSync(new URL(`../../src/i18n/locales/${language}/settings.json`, import.meta.url), 'utf8')).danger
      const doneTitle = copy.doneTitle.replaceAll('{{team}}', 'Design Studio')
      const localeSuffix = language === 'en-GB' ? '' : `-${language}`
      await page.goto(`${ADMIN_URL}/e2e/team-danger/index.html?flow=integration&state=${state}&language=${language}`)
      const danger = page.locator('a[href="/admin/advanced/tools?source=danger"]')
      await danger.waitFor()
      if (state === 'ready' && language === 'en-GB') {
        await screenshot('advanced-navigation')
      }
      await danger.click()
      await page.getByTestId('team-danger-delete').click()
      await page.getByTestId('confirm-dialog-confirm').click()
      assert.equal(await calls(), 0)
      await page.getByRole('dialog', { name: copy.finalTitle, exact: true }).waitFor()
      await page.waitForFunction(() => !document.querySelector('[data-testid="confirm-dialog-confirm"]')?.disabled)
      await page.getByTestId('confirm-dialog-confirm').click()
      if (state === 'failed') {
        await page.getByRole('alert').waitFor()
        await page.getByRole('heading', { name: copy.failedTitle, exact: true }).waitFor()
        assert.equal(await page.getByRole('heading', { name: doneTitle, exact: true }).count(), 0)
        await screenshot(`receipt-refused${localeSuffix}`)
        await page.getByRole('button', { name: copy.retry, exact: true }).click()
        await page.waitForFunction(() => window.teamDangerFixture.calls === 2)
        assert.equal(await page.evaluate(() => new Set(window.teamDangerFixture.requestIds).size), 1)
        await page.getByRole('button', { name: copy.leaveUnconfirmed, exact: true }).click()
        await page.getByRole('button', { name: 'Sign in', exact: true }).waitFor()
        assert.notEqual(await page.evaluate(() => sessionStorage.getItem('nessie.team-archive-receipt.v1')), null,
          'Leaving an unconfirmed operation must retain its recovery receipt')
      } else {
        await page.waitForFunction(() => window.teamDangerFixture.retired)
        if (state === 'receipt-failed') {
          await page.getByRole('alert').waitFor()
          assert.equal(await page.getByRole('heading', { name: doneTitle, exact: true }).count(), 0)
        }
        if (state === 'pending') {
          await page.getByRole('heading', { name: copy.pendingTitle.replaceAll('{{team}}', 'Design Studio'), exact: true }).waitFor()
          assert.equal(await page.getByRole('heading', { name: doneTitle, exact: true }).count(), 0)
          await screenshot(`receipt-pending${localeSuffix}`)
          await page.evaluate(() => window.teamDangerFixture.release())
        }
        await page.getByRole('heading', { name: doneTitle, exact: true }).waitFor()
        assert.equal(await calls(), 1)
        if (state === 'ready') {
          await screenshot(`receipt-archived${localeSuffix}`)
          await page.goto(`${ADMIN_URL}/e2e/team-danger/index.html?flow=integration&state=ready&entry=receipt&language=${language}`)
          await page.getByRole('heading', { name: doneTitle, exact: true }).waitFor()
          assert.equal(await calls(), 0, 'Reload must only read the receipt')
          await page.getByRole('button', { name: copy.continue, exact: true }).click()
          await page.getByRole('button', { name: 'Sign in', exact: true }).waitFor()
          assert.equal(await page.evaluate(() => sessionStorage.getItem('nessie.team-archive-receipt.v1')), null)
        }
      }
    }
    await page.close()
  }
  assert.deepEqual(errors, [])
} catch (error) {
  if (activePage && !activePage.isClosed()) {
    await activePage.screenshot({ path: path.join(output, 'failure.png'), fullPage: true })
    console.error(await activePage.locator('body').innerText())
    console.error(await activePage.evaluate(() => JSON.stringify(window.teamDangerFixture)))
  }
  throw error
} finally {
  await browser?.close()
  await stopProcess(server)
}
console.log(`Team Danger pages, navigation and signed-out receipt passed at 1280 and 390 px. Fixture authority; screenshots: ${output}`)
