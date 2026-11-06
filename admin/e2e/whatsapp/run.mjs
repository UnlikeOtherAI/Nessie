import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, API_URL, API_PORT, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess, waitForUrl } from '../navigation/lib/servers.mjs'

if (!process.env.DATABASE_URL?.includes('outbox')) throw new Error('Use a dedicated migrated outbox database.')
await assertFreshServersAvailable()
const output = resolve(process.env.WHATSAPP_SHOTS_DIR ?? resolve(REPO_ROOT, 'e2e/screenshots/whatsapp'))
await mkdir(output, { recursive: true })
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim()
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
    const phoneNumbers = (await state()).phoneNumbers
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390,
      locale: 'en-GB', timezoneId: 'Europe/London' })
    const errors = []
    context.on('page', page => page.on('pageerror', error => errors.push(String(error))))
    let resultSaves = 0
    await context.route(`${ADMIN_URL}/comms/**`, async route => {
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
      await page.getByRole('textbox', { name: 'Phone number', exact: false }).fill('07700900123')
      await page.getByRole('textbox', { name: 'Channel name', exact: false }).fill('Customer support')
      await page.getByRole('button', { name: 'Continue', exact: true }).click()
      await page.getByText('Add the country code, for example +44 7700 900123.', { exact: true }).waitFor()
      await shot(page, 'invalid-number', width)
      await page.getByRole('textbox', { name: 'Phone number', exact: false }).fill(phoneNumbers[3])
      await page.getByRole('button', { name: 'Continue', exact: true }).click()
      await page.getByText('This number can’t be connected.', { exact: false }).waitFor()
      assert.equal(await page.getByRole('textbox', { name: 'Phone number', exact: false }).getAttribute('aria-invalid'), 'true')
      await shot(page, 'number-in-use', width)
      await page.getByRole('textbox', { name: 'Phone number', exact: false }).fill(phoneNumbers[0])
      assert.equal(await page.getByText('This number can’t be connected.', { exact: false }).count(), 0)
      await page.getByRole('button', { name: 'Continue', exact: true }).click()
      await page.waitForURL('https://api.example.test/api/comms/whatsapp/signup')
      await page.getByRole('button', { name: 'Continue with Facebook', exact: true }).waitFor()
      assert.equal(new URL(page.url()).hash, '', 'the browser capability is removed before loading the SDK')
      await shot(page, 'facebook-entry', width)
      await page.reload()
      await page.getByText('This page has expired. In Nessie, go to Channels › Add channel › WhatsApp to continue.',
        { exact: true }).waitFor()
      await page.getByRole('button', { name: 'Return to Nessie', exact: true }).waitFor()
      assert.deepEqual(await page.evaluate(() => history.state), { nessieWhatsAppReturnInHistory: true },
        'only the non-secret return mode survives a reload')
      await shot(page, 'facebook-expired-return', width)
      await page.getByRole('button', { name: 'Return to Nessie', exact: true }).click()
      await page.getByTestId('whatsapp-connection').getByRole('button',
        { name: 'Continue with Facebook', exact: true }).click()
      await page.waitForURL('https://api.example.test/api/comms/whatsapp/signup')
      await page.getByRole('button', { name: 'Continue with Facebook', exact: true }).click()
      await page.evaluate(() => window.__fixtureFacebookCallback({}))
      await page.getByText('Nothing was connected. Try again, or go back to Nessie to use a different number.',
        { exact: true }).waitFor()
      await shot(page, 'facebook-cancelled', width)
      await page.getByRole('button', { name: 'Return to Nessie', exact: true }).click()
      await page.getByTestId('whatsapp-connection').getByRole('button', { name: 'Close', exact: true }).click()
      await page.getByRole('button', { name: 'Add channel', exact: true }).first().click()
      await page.getByTestId('add-channel-whatsapp').getByRole('button').click()
      const numbers = page.getByRole('combobox', { name: 'Finish connecting a number', exact: true })
      await numbers.waitFor()
      assert.ok(await numbers.inputValue(), 'the sole unfinished connection is already selected')
      await shot(page, 'continue-connection', width)
      await page.getByRole('button', { name: 'Continue', exact: true }).click()
      await page.getByRole('button', { name: 'Continue with Facebook', exact: true }).waitFor()
      await shot(page, 'resume-signup', width)
      await page.getByRole('button', { name: 'Continue with Facebook', exact: true }).click()
      await page.waitForURL('https://api.example.test/api/comms/whatsapp/signup')
      await page.getByRole('button', { name: 'Continue with Facebook', exact: true }).click()
      const pending = await state()
      const session = pending.sessions.find(candidate => candidate.phoneNumber === phoneNumbers[0])
      assert.ok(session, 'the current person’s requested number has a saved connection')
      const postEvent = async (origin, target = page, event = 'FINISH') => target.evaluate(({ origin, wabaId, phoneNumberId, event }) => {
        const source = document.createElement('iframe')
        source.hidden = true; document.body.append(source)
        window.dispatchEvent(new MessageEvent('message', { origin, source: source.contentWindow,
          data: JSON.stringify({ type: 'WA_EMBEDDED_SIGNUP', event,
            data: { waba_id: wabaId, phone_number_id: phoneNumberId } }) }))
        source.remove()
      }, { origin, wabaId: pending.wabaId, phoneNumberId: pending.phoneNumberId, event })
      await postEvent('https://www.facebook.com', page, 'ERROR')
      await page.getByText('The connection wasn’t completed.', { exact: true }).waitFor()
      await shot(page, 'facebook-failed', width)
      await page.getByRole('button', { name: 'Try again', exact: true }).click()
      await postEvent('https://attackerfacebook.com')
      assert.equal(resultSaves, 0)
      await postEvent('https://www.facebook.com')
      assert.equal(resultSaves, 0, 'finish metadata alone cannot authorize registration')
      await control('revoke')
      await page.evaluate(id => window.__fixtureFacebookCallback({ authResponse: { code: `synthetic-code-${id}` } }), session.id)
      await page.waitForURL(`${ADMIN_URL}/comms/accounts?whatsapp=${session.id}`)
      await page.getByText('Nessie couldn’t confirm you can still connect numbers for this team.', { exact: false }).waitFor()
      assert.equal((await state()).accountCreates, 0)
      await shot(page, 'authority-recovery', width)
      await control('restore')
      await control('refuse')
      await Promise.all([
        page.waitForResponse(response => response.url().endsWith(`/${session.id}/complete`) && response.status() === 200),
        page.getByRole('button', { name: 'Finish connecting', exact: true }).click(),
      ])
      await page.getByText('Nessie is linking your number to your team.', { exact: true }).waitFor()
      await shot(page, 'registering', width)
      await control('reconcile')
      await page.getByText('WhatsApp didn’t accept this number.', { exact: false }).waitFor()
      await shot(page, 'provider-refused', width)
      await control('uncertain')
      await Promise.all([
        page.waitForResponse(response => response.url().endsWith(`/${session.id}/retry`) && response.status() === 200),
        page.getByRole('button', { name: 'Try again', exact: true }).click(),
      ])
      await control('reconcile')
      await page.getByText('WhatsApp hasn’t confirmed this number yet.', { exact: false }).waitFor()
      await shot(page, 'registration-unconfirmed', width)
      const savedUrl = page.url()
      await page.close()
      page = await context.newPage()
      await page.goto(savedUrl)
      await page.getByText('WhatsApp hasn’t confirmed this number yet.', { exact: false }).waitFor()
      await shot(page, 'resumed-unconfirmed', width)
      const before = await state()
      await control('discover')
      await page.getByText('WhatsApp is still checking this number.', { exact: false })
        .waitFor({ timeout: 55_000 })
      await shot(page, 'provider-pending', width)
      await control('online')
      await page.getByRole('button', { name: 'Open channel', exact: true }).waitFor({ timeout: 55_000 })
      const after = await state()
      assert.equal(after.accountCreates, 1)
      assert.equal(after.senderCreates, before.senderCreates, 'discovery recovers the accepted sender without another create')
      await shot(page, 'connected', width)
      await page.getByRole('button', { name: 'Open channel', exact: true }).click()
      await page.getByTestId('whatsapp-connection').waitFor({ state: 'hidden' })
      await page.getByRole('button', { name: 'Open Inbox', exact: true }).waitFor()
      await page.getByText('Your number is linked to Nessie.', { exact: false }).waitFor()
      await page.getByRole('button', { name: 'Add access', exact: true }).waitFor()
      assert.equal(await page.getByText('Access could not be loaded.', { exact: true }).count(), 0)
      await shot(page, 'channel-linked', width)
      if (width === 390) {
        await page.getByRole('button', { name: 'Back to Channels', exact: true }).click()
        await page.getByText('Not active yet', { exact: true }).waitFor()
        await shot(page, 'channel-linked-list', width)
        await page.getByRole('link', { name: 'Customer support', exact: false }).click()
        await page.getByRole('button', { name: 'Open Inbox', exact: true }).waitFor()
      } else await page.getByText('Not active yet', { exact: true }).waitFor()
      await control(width === 390 ? 'inbound?username=true' : 'inbound')
      await page.getByRole('button', { name: 'Open Inbox', exact: true }).click()
      await page.getByText('Bonjour, can I book a table for Friday?', { exact: false }).first().waitFor()
      assert.equal(await page.getByText('Callback text is not used as the stored message.', { exact: false }).count(), 0)
      const incoming = page.getByText('Bonjour, can I book a table for Friday?', { exact: false }).first()
      await incoming.click()
      await page.locator('[data-virtual-transcript]').getByText('Bonjour, can I book a table for Friday?',
        { exact: true }).waitFor()
      if (width === 390) await page.getByText('US.ABC447700900099', { exact: true }).first().waitFor()
      await page.evaluate(() => window.__fixtureOpenRoute('/comms/accounts'))
      await page.getByRole('button', { name: 'Add channel', exact: true }).first().click()
      await page.getByTestId('add-channel-whatsapp').getByRole('button').click()
      await page.getByRole('textbox', { name: 'Phone number', exact: false }).fill(phoneNumbers[1])
      await page.getByRole('textbox', { name: 'Channel name', exact: false }).fill('Second number')
      await page.getByRole('button', { name: 'Continue', exact: true }).click()
      await page.waitForURL('https://api.example.test/api/comms/whatsapp/signup')
      await page.getByRole('button', { name: 'Continue with Facebook', exact: true }).waitFor()
      await page.getByRole('button', { name: 'Return to Nessie', exact: true }).click()
      await page.getByRole('button', { name: 'Cancel connection', exact: true }).click()
      await page.getByText('Your number wasn’t linked to Nessie. Close this screen to start again.', { exact: true }).waitFor()
      await shot(page, 'connection-cancelled', width)
      await page.getByTestId('whatsapp-connection').getByRole('button', { name: 'Close', exact: true }).click()
      const start = await fetch(`${API_URL}/api/comms/whatsapp/connect`, { method: 'POST',
        headers: { origin: ADMIN_URL, 'content-type': 'application/json' }, body: JSON.stringify({
          idempotencyKey: randomUUID(), phoneNumber: phoneNumbers[2], displayName: 'Standalone handoff', locale: 'en-GB',
        }) }).then(response => response.json())
      const external = await context.newPage()
      await external.goto(start.data.launchUrl)
      await external.getByText('You can close this tab to go back to Nessie.', { exact: true }).waitFor()
      assert.equal(await external.getByRole('button', { name: 'Return to Nessie', exact: true }).isVisible(), false)
      await shot(external, 'facebook-new-tab', width)
      await external.getByRole('button', { name: 'Continue with Facebook', exact: true }).click()
      await external.evaluate(id => window.__fixtureFacebookCallback({ authResponse: { code: `synthetic-code-${id}` } }),
        start.data.session.id)
      await postEvent('https://www.facebook.com', external)
      await external.getByText('Facebook is done. Go back to Nessie to finish connecting this number.', { exact: true }).waitFor()
      await shot(external, 'facebook-done', width)
      await external.reload()
      await external.getByText('This page has expired. In Nessie, go to Channels › Add channel › WhatsApp to continue.',
        { exact: true }).waitFor()
      await shot(external, 'facebook-expired', width)
      await external.close()
      await control('unconfigured')
      await page.reload()
      await page.getByRole('button', { name: 'Add channel', exact: true }).first().click()
      await page.getByText('WhatsApp isn’t set up on this Nessie server yet.', { exact: true }).waitFor()
      await shot(page, 'not-configured', width)
      assert.deepEqual(errors, [])
      await writeFile(resolve(output, `result-${width}.json`), JSON.stringify({ revision, width,
        completedAt: new Date().toISOString(), passed: true, externalProviders: 'synthetic',
        database: 'dedicated PostgreSQL', flows: ['signup', 'cancellation', 'permission recovery',
          'provider refusal and retry', 'uncertain registration recovery', 'channel detail',
          'duplicate callback to Inbox reader', ...(width === 390 ? ['username-only Inbox address'] : []),
          'hosted completion and expiry'] }, null, 2) + '\n')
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
