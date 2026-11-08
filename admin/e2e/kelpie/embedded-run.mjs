import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const screenshots = resolve(process.env.KELPIE_EVIDENCE_DIR || '../.artifacts/embedded-kelpie')
await mkdir(screenshots, { recursive: true })
const server = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } })
    await context.addInitScript(() => {
      window.__nessieNativeKelpie = { protocolVersion: 1, nonce: 'dddddddd-0000-4000-8000-000000000099' }
      window.__kelpieMessages = []
      window.ReactNativeWebView = { postMessage: text => {
        const message = JSON.parse(text)
        if (message.type !== 'nessie:kelpie') return
        window.__kelpieMessages.push(message)
        const ack = ok => window.dispatchEvent(new CustomEvent('nessie:kelpie-result', { detail: {
          nonce: message.nonce, requestId: message.requestId, ok,
        } }))
        if (message.action === 'open') {
          if (new URLSearchParams(location.search).has('hold-first-open')
            && window.__kelpieMessages.filter(value => value.action === 'open').length === 1) {
            window.__heldKelpieOpenAck = ack
            return
          }
          if (new URLSearchParams(location.search).has('native-error')) { ack(false); return }
          // A real provider may need renewal before native presentation acknowledges Open.
          window.dispatchEvent(new CustomEvent('nessie:kelpie-host-request', { detail: {
            protocolVersion: 1, nonce: message.nonce, session: message.grant.session,
            requestId: crypto.randomUUID(), action: 'session',
          } }))
          window.__kelpieOpenAck = ack
        } else if (message.action === 'session') {
          ack(true)
          window.__kelpieOpenAck?.(true)
        } else ack(true)
      } }
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    const load = async (query = '') => {
      await page.goto(ADMIN_URL + '/e2e/kelpie/index.html' + query)
      await page.locator('[data-ready="true"]').waitFor()
      await page.waitForFunction(() => window.__kelpieFixture)
    }
    const actions = () => page.evaluate(() => window.__kelpieMessages.map(message => message.action))
    const accountAction = action => page.evaluate(action => {
      const opened = window.__kelpieMessages.findLast(message => message.action === 'open')
      window.dispatchEvent(new CustomEvent('nessie:kelpie-host-request', { detail: {
        protocolVersion: 1, nonce: opened.nonce, requestId: crypto.randomUUID(),
        session: opened.grant.session, action,
      } }))
    }, action)
    await load()
    const open = page.getByRole('button', { name: 'Open browser on this device', exact: true })
    await page.evaluate(() => {
      delete window.__nessieNativeKelpie
      window.dispatchEvent(new Event('nessie:native-shell-info'))
    })
    await open.waitFor({ state: 'hidden' })
    await page.evaluate(() => {
      window.__nessieNativeKelpie = { protocolVersion: 1, nonce: 'dddddddd-0000-4000-8000-000000000099' }
      window.dispatchEvent(new Event('nessie:native-shell-info'))
    })
    await open.waitFor({ state: 'visible' })
    assert.ok((await open.boundingBox()).height >= 44)
    await open.click()
    await page.waitForFunction(() => window.__kelpieFixture.grants === 2)
    await open.waitFor({ state: 'visible' })
    assert.equal(await open.isEnabled(), true)
    assert.deepEqual((await actions()).filter(value => value !== 'retire'), ['open', 'session'])
    await page.screenshot({ path: resolve(screenshots, 'home-' + width + '.png'), fullPage: true, animations: 'disabled' })
    await page.getByTestId('fixture-picker').click()
    const picker = page.getByRole('dialog')
    await picker.getByRole('button', { name: 'Open browser on this device', exact: true }).click()
    await page.waitForFunction(() => window.__kelpieFixture.grants === 4)
    await page.screenshot({ path: resolve(screenshots, 'picker-' + width + '.png'), fullPage: true, animations: 'disabled' })
    await page.keyboard.press('Escape')
    await accountAction('signIn')
    await page.waitForURL('**/settings/accounts')
    await load()
    await open.click()
    await page.waitForFunction(() => window.__kelpieFixture.grants === 2)
    await accountAction('signOut')
    await page.waitForURL('**/login')
    await page.waitForFunction(() => document.querySelector('[data-testid=fixture-person]')?.textContent === '')
    await page.waitForFunction(() => window.__kelpieMessages.at(-1)?.action === 'retire')
    await load('?state=empty')
    await page.getByText('Open Kelpie inside Nessie on this device. Nessie signs you in automatically.', { exact: true }).waitFor()
    await open.click()
    await page.waitForFunction(() => window.__kelpieFixture.grants === 2)
    await page.screenshot({ path: resolve(screenshots, 'empty-' + width + '.png'), fullPage: true, animations: 'disabled' })
    await load('?state=grant-error')
    await open.click()
    await page.getByText('Could not open the browser. Try again.', { exact: true }).waitFor()
    assert.equal((await actions()).includes('open'), false)
    await page.screenshot({ path: resolve(screenshots, 'grant-error-' + width + '.png'), fullPage: true, animations: 'disabled' })
    await page.getByTestId('fixture-picker').click()
    await picker.getByRole('button', { name: 'Open browser on this device', exact: true }).click()
    await picker.getByText('Could not open the browser. Try again.', { exact: true }).waitFor()
    await page.screenshot({ path: resolve(screenshots, 'picker-error-' + width + '.png'), fullPage: true, animations: 'disabled' })
    await load('?native-error=1')
    await open.click()
    await page.getByText('Could not open the browser. Try again.', { exact: true }).waitFor()
    assert.equal((await actions()).at(-1), 'retire')
    await load('?state=logout-error')
    await open.click()
    await page.waitForFunction(() => window.__kelpieFixture.grants === 2)
    await accountAction('signOut')
    await page.getByText('Could not confirm sign-out. Browser access has stopped. Open your account menu and try signing out again.', { exact: true }).waitFor()
    assert.equal(await page.getByTestId('fixture-person').textContent(), 'fixture-person')
    assert.equal((await actions()).at(-1), 'retire')
    await page.screenshot({ path: resolve(screenshots, 'sign-out-error-' + width + '.png'), fullPage: true, animations: 'disabled' })
    await page.evaluate(() => { window.__kelpieFixture.logoutFails = false })
    await open.click()
    await page.waitForFunction(() => window.__kelpieFixture.grants === 4)
    await accountAction('signOut')
    await page.waitForURL('**/login')
    await page.waitForFunction(() => document.querySelector('[data-testid=fixture-person]')?.textContent === '')
    await load('?hold-first-open=1')
    await open.click()
    await page.waitForFunction(() => window.__kelpieFixture.grants === 1)
    await page.evaluate(() => window.__kelpieFixture.person('replacement-person'))
    await page.waitForFunction(() => document.querySelector('[data-testid=fixture-person]')?.textContent === 'replacement-person')
    await page.getByTestId('fixture-picker').click()
    await picker.getByRole('button', { name: 'Open browser on this device', exact: true }).click()
    await page.waitForFunction(() => window.__kelpieFixture.grants === 3)
    const beforeStaleAck = await actions()
    await page.evaluate(() => window.__heldKelpieOpenAck(true))
    await page.getByText('Could not open the browser. Try again.', { exact: true }).waitFor()
    assert.deepEqual(await actions(), beforeStaleAck)
    await load('?state=grant-delayed')
    await open.click()
    await page.waitForFunction(() => window.__kelpieFixture.grants === 1)
    await page.evaluate(() => window.__kelpieFixture.person('another-person'))
    await page.waitForFunction(() => document.querySelector('[data-testid=fixture-person]')?.textContent === 'another-person')
    await page.evaluate(() => window.__kelpieFixture.release())
    await page.getByText('Could not open the browser. Try again.', { exact: true }).waitFor()
    assert.equal((await actions()).includes('open'), false)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log('Embedded Kelpie doorways, late capability, renewal, refusal, account replacement and sign-out recovery passed at 1280/390.')
} finally {
  await browser.close()
  await stopProcess(server)
}
