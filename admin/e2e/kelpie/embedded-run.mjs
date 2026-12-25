import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const screenshots = resolve(process.env.KELPIE_EVIDENCE_DIR || '../.artifacts/embedded-kelpie')
await mkdir(screenshots, { recursive: true })
const server = await startAdmin({ reuseExisting: false, env: { NESSIE_KELPIE_E2E_FIXTURE: '1' } })
const browser = await launchBrowser()
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } })
    await context.addInitScript(() => {
      window.__nessieNativeKelpie = { protocolVersion: 1, nonce: 'dddddddd-0000-4000-8000-000000000099' }
      if (new URLSearchParams(location.search).has('local-browser')) {
        window.__nessieNativeKelpieLocalBrowser = { ...window.__nessieNativeKelpie }
        window.__nessieNativeKelpiePresentation = { ...window.__nessieNativeKelpie }
      }
      if (new URLSearchParams(location.search).has('assistant')) {
        window.__fixtureSockets = []
        window.WebSocket = class extends EventTarget {
          static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3
          readyState = 1
          constructor() { super(); window.__fixtureSockets.push(this); setTimeout(() => this.dispatchEvent(new Event('open')), 0) }
          send() { setTimeout(() => this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({
            type: 'subscribed', scopes: [], snapshot: { agents: [] },
          }) })), 0) }
          close() { this.readyState = 3 }
        }
      }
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
        } else {
          if (message.action === 'openLocal') window.dispatchEvent(new CustomEvent('nessie:kelpie-host-request', { detail: {
            protocolVersion: 1, nonce: message.nonce, requestId: message.requestId,
            session: message.profile.session, action: 'connection', installationId: 'bbbbbbbb-0000-4000-8000-000000000088',
          } }))
          ack(true)
        }
      } }
      if (new URLSearchParams(location.search).has('desktop-standby')) {
        window.__nessieDesktopPlatform = 'windows'
        window.__nessieNativeKelpieStandby = { ...window.__nessieNativeKelpie }
        window.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
          if (command !== 'desktop_kelpie') return
          const message = args.message
          window.__kelpieMessages.push(message)
          if (message.action !== 'prepareLocal' && message.action !== 'openLocal') return
          window.dispatchEvent(new CustomEvent('nessie:kelpie-host-request', { detail: {
            protocolVersion: 1, nonce: message.nonce, requestId: message.requestId,
            session: message.profile.session, action: 'connection', installationId: 'BBBBBBBB-0000-4000-8000-000000000088',
          } }))
        } }
      }
    })
    const page = await context.newPage()
    page.setDefaultNavigationTimeout(120_000)
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    const load = async (query = '') => {
      await page.goto(ADMIN_URL + '/e2e/kelpie/index.html' + query)
      await page.locator('[data-ready="true"]').waitFor()
      await page.waitForFunction(() => window.__kelpieFixture)
    }
    const actions = () => page.evaluate(() => window.__kelpieMessages.map(message => message.action))
    const accountAction = action => page.evaluate(action => {
      const opened = window.__kelpieMessages.findLast(message => message.action === 'open' || message.action === 'openLocal')
      window.dispatchEvent(new CustomEvent('nessie:kelpie-host-request', { detail: {
        protocolVersion: 1, nonce: opened.nonce, requestId: crypto.randomUUID(),
        session: opened.profile?.session ?? opened.grant.session, action,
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
    await page.getByText('Open the browser on this device. Your assistant can use its tabs.', { exact: true }).waitFor()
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
    await page.getByText('Sign-out failed. Retry from your account menu. Browser access has stopped.', { exact: true }).waitFor()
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
    await load('?local-browser=1&state=grant-delayed')
    await open.click()
    await page.waitForFunction(() => window.__kelpieFixture.grants === 1)
    assert.equal(await open.isEnabled(), true, 'local presentation must finish before a grant is available')
    assert.deepEqual((await actions()).filter(value => value !== 'retire'), ['openLocal'])
    assert.equal(await page.evaluate(() => window.__kelpieMessages.findLast(m => m.action === 'openLocal').profile.subject),
      'fixture-person-uoa', 'local files use the upstream reference, never the Nessie user id')
    await page.evaluate(() => window.__kelpieFixture.release())
    await page.waitForFunction(() => window.__kelpieMessages.at(-1)?.action === 'authorize')
    await accountAction('signOut')
    await page.waitForURL('**/login')
    await load('?local-browser=1&state=grant-error')
    await open.click()
    await page.waitForFunction(() => window.__kelpieMessages.at(-1)?.action === 'deauthorize')
    assert.equal(await open.isEnabled(), true)
    assert.equal(await page.getByText('Could not open the browser. Try again.', { exact: true }).count(), 0)
    assert.equal((await actions()).includes('retire'), true, 'the initial identity still retires the prior document')
    assert.deepEqual((await actions()).filter(value => value !== 'retire'), ['openLocal', 'deauthorize'])
    await open.click()
    await page.waitForFunction(() => window.__kelpieMessages.filter(m => m.action === 'openLocal').length === 2)
    assert.equal(await page.evaluate(() => {const opens=window.__kelpieMessages.filter(m=>m.action==='openLocal');
      return opens[0].profile.session === opens[1].profile.session}), true, 'reopening retains the profile binding')
    await page.evaluate(() => window.__kelpieFixture.team('another-team'))
    await page.waitForFunction(() => window.__kelpieMessages.at(-1)?.action === 'deauthorize')
    await load('?local-browser=1&assistant=1')
    await page.waitForFunction(() => window.__kelpieFixture.acknowledged)
    assert.equal(await page.evaluate(() => window.__kelpieFixture.acknowledgements.length), 2)
    assert.equal(await page.evaluate(() => window.__kelpieFixture.acknowledgements[0].installationId),
      'bbbbbbbb-0000-4000-8000-000000000088')
    assert.deepEqual((await actions()).filter(value => value !== 'retire'), ['openLocal', 'authorize'])
    await load('?local-browser=1&assistant=1&state=grant-delayed')
    await page.waitForFunction(() => window.__kelpieFixture.grants === 1)
    assert.equal(await page.evaluate(() => window.__kelpieFixture.acknowledgements.length), 0)
    await page.evaluate(() => window.__kelpieFixture.release())
    await page.waitForFunction(() => window.__kelpieFixture.acknowledged)
    await load('?local-browser=1&assistant=1&state=grant-error')
    await page.waitForFunction(() => window.__kelpieFixture.acknowledged)
    assert.equal(await page.evaluate(() => window.__kelpieFixture.acknowledgements[0].status), 'failed')
    assert.equal((await actions()).includes('authorize'), false)
    await load('?local-browser=1&assistant=1&hold-presentation=1')
    await page.waitForFunction(() => window.__kelpieFixture.presentationClient)
    const announce = (clientId, threadId) => page.evaluate(({clientId,threadId}) => {
      for(const socket of window.__fixtureSockets) socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({
        type: 'event', event: 'kelpie.presentation', data: { clientId, threadId }, ts: new Date().toISOString(),
      }) }))
    }, {clientId,threadId})
    await page.evaluate(() => { window.__kelpieFixture.presentationEnabled = true })
    await announce('dddddddd-0000-4000-8000-000000000098', 'dddddddd-0000-4000-8000-000000000001')
    assert.equal((await actions()).includes('openLocal'), false)
    const clientId = await page.evaluate(() => window.__kelpieFixture.presentationClient)
    await announce(clientId, 'dddddddd-0000-4000-8000-000000000001')
    await page.waitForFunction(() => window.__kelpieFixture.acknowledged)
    assert.equal((await actions()).filter(value => value === 'openLocal').length, 1)
    await announce(clientId, 'dddddddd-0000-4000-8000-000000000001')
    assert.equal((await actions()).filter(value => value === 'openLocal').length, 1)
    await load('?local-browser=1&desktop-standby=1')
    await page.waitForFunction(() => window.__kelpieMessages.some(value => value.action === 'authorize'))
    await page.getByTestId('actual-composer').getByRole('button', { name: 'Send message', exact: true }).click()
    const sent = JSON.parse(await page.getByTestId('sent-context').textContent())
    assert.equal(sent.nativeBrowserInstallationId, 'bbbbbbbb-0000-4000-8000-000000000088')
    assert.match(sent.nativeBrowserClientId, /^[a-f0-9-]{36}$/)
    assert.equal(sent.kelpieDeviceId, undefined)
    assert.equal((await actions()).includes('openLocal'), false)
    await open.click()
    await page.waitForFunction(() => window.__kelpieMessages.some(value => value.action === 'openLocal'))
    const profiles = await page.evaluate(() => window.__kelpieMessages
      .filter(value => value.profile).map(value => value.profile))
    assert.deepEqual(profiles[0], profiles.at(-1))
    assert.equal(profiles[0].accountLabel, 'Alex')
    await page.evaluate(() => window.__kelpieFixture.person('replacement-person'))
    await page.waitForFunction(() => window.__kelpieMessages.some(value =>
      value.action === 'prepareLocal' && value.profile.subject === 'replacement-person-uoa'))
    const replacement = await page.evaluate(() => window.__kelpieMessages.findLast(value => value.profile).profile)
    assert.notEqual(replacement.session, profiles[0].session)
    assert.equal(replacement.accountLabel, 'Robin')
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log('Embedded Kelpie doorways, late capability, renewal, refusal, account replacement and sign-out recovery passed at 1280/390.')
} finally {
  await browser.close()
  await stopProcess(server)
}
