import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, API_URL, API_PORT, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess, waitForUrl } from '../navigation/lib/servers.mjs'

if (!process.env.DATABASE_URL?.includes('outbox')) throw new Error('Use a dedicated migrated outbox database.')
await assertFreshServersAvailable()
const output = resolve(process.env.WHATSAPP_SHOTS_DIR ?? resolve(REPO_ROOT, 'e2e/screenshots/whatsapp'))
await mkdir(output, { recursive: true })
const admin = await startAdmin({ reuseExisting: false, env: { NESSIE_WHATSAPP_E2E_FIXTURE: '1' } })
assert.match(await fetch(ADMIN_URL).then(response => response.text()), /@vite\/client/u)
const browser = await launchBrowser()
const state = () => fetch(`${API_URL}/api/__fixture/state`).then(response => response.json())
const control = async name => {
  const response = await fetch(`${API_URL}/api/__fixture/${name}`, { method: 'POST' })
  assert.equal(response.status, 200, await response.text())
}
const startApi = async () => {
  const child = spawn(process.execPath, ['--import', 'tsx', 'test/whatsapp-browser-server.ts'], {
    cwd: resolve(REPO_ROOT, 'api'), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, NESSIE_WHATSAPP_E2E_FIXTURE: '1', NESSIE_API_PORT: String(API_PORT) },
  })
  const log = []
  child.stdout.on('data', chunk => log.push(String(chunk)))
  child.stderr.on('data', chunk => log.push(String(chunk)))
  const exited = new Promise(done => child.on('exit', done))
  const server = { child, exited }
  try { await waitForUrl(`${API_URL}/health`, { label: 'WhatsApp API', timeoutMs: 60_000 }) } catch (error) {
    await stopProcess(server)
    throw new Error(`${error.message}\n${log.join('').slice(-6000)}`)
  }
  return server
}
const shot = async (page, name, width) => page.screenshot({ animations: 'disabled',
  path: resolve(output, `${name}-${width}.png`) })
try {
  for (const width of [1280, 390]) {
    const api = await startApi()
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390,
      locale: 'en-GB', timezoneId: 'Europe/London' })
    const errors = []
    context.on('page', page => page.on('pageerror', error => errors.push(String(error))))
    let resultSaves = 0
    await context.route(`${ADMIN_URL}/comms/accounts**`, async route => {
      if (route.request().resourceType() !== 'document') return route.continue()
      const response = await fetch(`${ADMIN_URL}/e2e/whatsapp/index.html`)
      await route.fulfill({ status: response.status, contentType: 'text/html', body: await response.text() })
    })
    await context.route('https://api.example.test/**', async route => {
      const request = route.request()
      if (request.url().endsWith('/result')) resultSaves += 1
      const response = await fetch(`${API_URL}${new URL(request.url()).pathname}`, {
        method: request.method(), headers: request.headers(), body: request.postData() ?? undefined,
      })
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers),
        body: Buffer.from(await response.arrayBuffer()) })
    })
    await context.route('https://connect.facebook.net/en_US/sdk.js', route => route.fulfill({
      contentType: 'application/javascript', body: `window.FB={init(){},login(callback){window.__fixtureFacebookCallback=callback;}};
        window.fbAsyncInit();`,
    }))
    let page = await context.newPage()
    page.setDefaultTimeout(30_000)
    page.setDefaultNavigationTimeout(120_000)
    try {
      await page.goto(`${ADMIN_URL}/comms/accounts`)
      await page.getByRole('button', { name: 'Add channel', exact: true }).first().click()
      const dialog = page.getByRole('dialog')
      await dialog.getByTestId('add-channel-whatsapp').getByRole('button').waitFor()
      await shot(page, 'catalog', width)
      await dialog.getByTestId('add-channel-whatsapp').getByRole('button').click()
      await page.getByRole('textbox', { name: 'Phone number', exact: false }).waitFor()
      await shot(page, 'number-form', width)
      await page.getByRole('textbox', { name: 'Phone number', exact: false }).fill('07863754949')
      await page.getByRole('textbox', { name: 'Channel name', exact: false }).fill('Customer support')
      await page.getByRole('button', { name: 'Continue', exact: true }).click()
      await page.getByText('Enter a full phone number with its country code.', { exact: true }).waitFor()
      await shot(page, 'invalid-number', width)
      await page.getByRole('textbox', { name: 'Phone number', exact: false }).fill('+447700900001')
      await page.getByRole('button', { name: 'Continue', exact: true }).click()
      await page.waitForURL('https://api.example.test/api/comms/whatsapp/signup')
      await page.getByRole('button', { name: 'Continue with Facebook', exact: true }).waitFor()
      assert.equal(new URL(page.url()).hash, '', 'the browser capability is removed before loading the SDK')
      await shot(page, 'facebook-entry', width)
      await page.getByRole('button', { name: 'Continue with Facebook', exact: true }).click()
      await page.evaluate(() => window.__fixtureFacebookCallback({}))
      await page.getByText('Nothing was connected. You can try again.', { exact: true }).waitFor()
      await shot(page, 'facebook-cancelled', width)
      await page.goBack()
      await page.getByRole('button', { name: 'Back', exact: true }).click()
      await page.getByRole('button', { name: 'Add channel', exact: true }).first().click()
      await page.getByTestId('add-channel-whatsapp').getByRole('button').click()
      await page.getByRole('combobox', { name: 'Continue a connection', exact: true }).waitFor()
      await shot(page, 'continue-connection', width)
      await page.getByRole('combobox', { name: 'Continue a connection', exact: true }).selectOption({ label: '+447700900001' })
      await page.getByRole('button', { name: 'Continue', exact: true }).click()
      await page.getByRole('button', { name: 'Continue with Facebook', exact: true }).waitFor()
      await shot(page, 'resume-signup', width)
      await page.getByRole('button', { name: 'Continue with Facebook', exact: true }).click()
      await page.waitForURL('https://api.example.test/api/comms/whatsapp/signup')
      await page.getByRole('button', { name: 'Continue with Facebook', exact: true }).click()
      const pending = await state()
      const session = pending.sessions[0]
      const postEvent = async origin => page.evaluate(({ origin, wabaId, phoneNumberId }) => {
        const source = document.createElement('iframe')
        source.hidden = true; document.body.append(source)
        window.dispatchEvent(new MessageEvent('message', { origin, source: source.contentWindow,
          data: JSON.stringify({ type: 'WA_EMBEDDED_SIGNUP', event: 'FINISH',
            data: { waba_id: wabaId, phone_number_id: phoneNumberId } }) }))
        source.remove()
      }, { origin, wabaId: pending.wabaId, phoneNumberId: pending.phoneNumberId })
      await postEvent('https://attackerfacebook.com')
      assert.equal(resultSaves, 0)
      await postEvent('https://www.facebook.com')
      assert.equal(resultSaves, 0, 'finish metadata alone cannot authorize registration')
      await control('revoke')
      await page.evaluate(id => window.__fixtureFacebookCallback({ authResponse: { code: `synthetic-code-${id}` } }), session.id)
      await page.waitForURL(`${ADMIN_URL}/comms/accounts?whatsapp=${session.id}`)
      await page.getByText('Your permission to finish this connection needs to be renewed.', { exact: false }).waitFor()
      assert.equal((await state()).accountCreates, 0)
      await shot(page, 'authority-recovery', width)
      await control('restore')
      await control('refuse')
      await Promise.all([
        page.waitForResponse(response => response.url().endsWith(`/${session.id}/complete`) && response.status() === 200),
        page.getByRole('button', { name: 'Finish connecting', exact: true }).click(),
      ])
      await page.getByText('Nessie is connecting your number and setting up messages.', { exact: true }).waitFor()
      await shot(page, 'registering', width)
      await control('reconcile')
      await page.getByText('The provider could not connect this number.', { exact: false }).waitFor()
      await shot(page, 'provider-refused', width)
      await control('uncertain')
      await Promise.all([
        page.waitForResponse(response => response.url().endsWith(`/${session.id}/retry`) && response.status() === 200),
        page.getByRole('button', { name: 'Try again', exact: true }).click(),
      ])
      await control('reconcile')
      await page.getByText('Registration has not been confirmed.', { exact: false }).waitFor()
      await shot(page, 'registration-unconfirmed', width)
      const savedUrl = page.url()
      await page.close()
      page = await context.newPage()
      await page.goto(savedUrl)
      await page.getByText('Registration has not been confirmed.', { exact: false }).waitFor()
      await shot(page, 'resumed-unconfirmed', width)
      const before = await state()
      await control('discover')
      await page.getByText('Meta or Twilio is still processing this connection.', { exact: false })
        .waitFor({ timeout: 55_000 })
      await shot(page, 'provider-pending', width)
      await control('online')
      await page.getByRole('button', { name: 'Open channel', exact: true }).waitFor({ timeout: 55_000 })
      const after = await state()
      assert.equal(after.accountCreates, 1)
      assert.equal(after.senderCreates, before.senderCreates, 'discovery recovers the accepted sender without another create')
      await shot(page, 'connected', width)
      await page.getByRole('button', { name: 'Back', exact: true }).click()
      await page.getByRole('button', { name: 'Add channel', exact: true }).first().click()
      await page.getByTestId('add-channel-whatsapp').getByRole('button').click()
      await page.getByRole('textbox', { name: 'Phone number', exact: false }).fill('+447700900002')
      await page.getByRole('textbox', { name: 'Channel name', exact: false }).fill('Second number')
      await page.getByRole('button', { name: 'Continue', exact: true }).click()
      await page.waitForURL('https://api.example.test/api/comms/whatsapp/signup')
      await page.getByRole('button', { name: 'Continue with Facebook', exact: true }).waitFor()
      await page.goBack()
      await page.getByRole('button', { name: 'Cancel connection', exact: true }).click()
      await page.getByText('This connection was cancelled. Your number was not connected to Nessie.', { exact: true }).waitFor()
      await shot(page, 'connection-cancelled', width)
      await page.getByRole('button', { name: 'Back', exact: true }).click()
      await control('unconfigured')
      await page.reload()
      await page.getByRole('button', { name: 'Add channel', exact: true }).first().click()
      await page.getByText('WhatsApp setup is not complete on this server yet.', { exact: true }).waitFor()
      await shot(page, 'not-configured', width)
      assert.deepEqual(errors, [])
      process.stdout.write(`WhatsApp desktop/phone flow passed at ${width}px\n`)
    } catch (error) {
      await shot(page, 'failure', width).catch(() => {})
      process.stderr.write(`${JSON.stringify(await state())}\n`)
      throw error
    } finally {
      await context.close()
      await control('finish').catch(() => {})
      await stopProcess(api)
    }
  }
} finally {
  await browser.close()
  await stopProcess(admin)
}
