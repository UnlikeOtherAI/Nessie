import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, API_URL, API_PORT, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess, waitForUrl } from '../navigation/lib/servers.mjs'

if (!process.env.DATABASE_URL?.includes('outbox')) throw new Error('Use a dedicated migrated outbox database.')
await assertFreshServersAvailable()
const output = resolve(process.env.OUTBOX_LIVE_SHOTS_DIR ?? resolve(REPO_ROOT, 'e2e/screenshots/outbox-live'))
await mkdir(output, { recursive: true })
const admin = await startAdmin({ reuseExisting: false, env: { NESSIE_OUTBOX_E2E_FIXTURE: '1' } })
assert.match(await fetch(ADMIN_URL).then(response => response.text()), /@vite\/client/u)
const browser = await launchBrowser()
const fixtureUrl = path => `${ADMIN_URL}/e2e/outbox-live/index.html?path=${encodeURIComponent(path)}`
const state = () => fetch(`${API_URL}/api/__fixture/state`).then(response => response.json())
const control = name => fetch(`${API_URL}/api/__fixture/${name}`, { method: 'POST' })
const startApi = async () => {
  const child = spawn(process.execPath, ['--import', 'tsx', 'test/outbox-browser-server.ts'], {
    cwd: resolve(REPO_ROOT, 'api'), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, NESSIE_OUTBOX_E2E_FIXTURE: '1', NESSIE_API_PORT: String(API_PORT) },
  })
  const log = []
  child.stdout.on('data', chunk => log.push(String(chunk)))
  child.stderr.on('data', chunk => log.push(String(chunk)))
  const exited = new Promise(done => child.on('exit', done))
  const server = { child, exited }
  try { await waitForUrl(`${API_URL}/health`, { label: 'Outbox API', timeoutMs: 60_000 }) } catch (error) {
    await stopProcess(server)
    throw new Error(`${error.message}\n${log.join('').slice(-6000)}`)
  }
  return server
}
const shot = async (page, name, width) => {
  await page.screenshot({ animations: 'disabled', path: resolve(output, `${name}-${width}.png`) })
}
try {
  for (const width of [1280, 390]) {
    const api = await startApi()
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390,
      locale: 'en-GB', timezoneId: 'Europe/London' })
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    page.setDefaultNavigationTimeout(120_000)
    const errors = []
    let expectedCreditRefusal = ''
    let expectedSendRefusal = ''
    page.on('pageerror', error => errors.push(String(error)))
    page.on('console', message => {
      // HTTP refusals are checked below by exact URL/status; retain other console failures.
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource:')) errors.push(message.text())
    })
    page.on('response', response => {
      if (response.status() >= 400 && !(response.status() === 402 && response.url() === expectedCreditRefusal)
        && !(response.status() === 422 && response.url() === expectedSendRefusal)) {
        errors.push(`HTTP ${response.status()} ${response.url()}`)
      }
    })
    try {
      const initial = await state()
      const crown = initial.items.find(item => item.recipientKey === 'crown')
      const plough = initial.items.find(item => item.recipientKey === 'plough')
      await page.goto(fixtureUrl('/request'))
      await page.getByRole('link', { name: 'Review in the Outbox', exact: true }).waitFor()
      await shot(page, 'request-doorway', width)
      await page.getByRole('link', { name: 'Review in the Outbox', exact: true }).click()
      await page.getByText('The Crown & Anchor', { exact: true }).first().waitFor()
      await shot(page, 'queue', width)
      await page.getByText('The Crown & Anchor', { exact: true }).first().click()
      const subject = page.getByRole('textbox', { name: 'Subject', exact: true })
      await subject.waitFor()
      await shot(page, 'review', width)
      if (width === 390) {
        await page.getByRole('button', { name: 'Back to Outbox', exact: true }).click()
        await page.getByText('The Crown & Anchor', { exact: true }).first().click()
        await subject.waitFor()
      }
      const saved = page.waitForResponse(response => response.url().endsWith(`/${crown.id}/edit`) && response.status() === 200)
      await subject.fill('Reviewed invitation')
      await saved
      const field = await subject.boundingBox()
      const sendButton = await page.getByRole('button', { name: 'Send email', exact: true }).boundingBox()
      assert.ok(field && sendButton && field.y + field.height <= sendButton.y, 'focused subject clears the action bar')
      await shot(page, 'edited', width)
      await page.goto(fixtureUrl(`/comms/outbox/${crown.id}?request=${initial.requestId}`))
      await page.getByRole('textbox', { name: 'Subject', exact: true }).waitFor()
      assert.equal(await page.getByRole('textbox', { name: 'Subject', exact: true }).inputValue(), 'Reviewed invitation')
      assert.equal((await control('reject-send-once')).status, 200)
      expectedSendRefusal = `${ADMIN_URL}/api/comms/outbox/${crown.id}/send`
      const rejected = page.waitForResponse(response => response.url() === expectedSendRefusal
        && response.status() === 422)
      await page.getByRole('button', { name: 'Send email', exact: true }).click()
      await rejected
      await page.getByText('Nothing was sent. Fix the sending account or message', { exact: false }).waitFor()
      assert.equal(await page.getByRole('button', { name: 'Use saved message', exact: true }).count(), 0)
      assert.equal((await state()).sent.length, 0)
      await shot(page, 'delivery-failed', width)
      assert.equal((await control('hold-send')).status, 200)
      await page.getByRole('button', { name: 'Send email', exact: true }).click()
      await page.getByText('Sending. This attempt is being checked', { exact: false }).waitFor()
      assert.equal(await page.getByRole('button', { name: 'Send email', exact: true }).count(), 0)
      assert.equal(await page.getByRole('textbox', { name: 'Subject', exact: true }).count(), 0)
      await shot(page, 'delivery-sending', width)
      assert.equal((await control('release-send')).status, 200)
      const receipt = page.getByRole('status').filter({ hasText: 'Sent to The Crown & Anchor.' })
      await receipt.getByText('Now showing The Plough.', { exact: false }).waitFor()
      assert.equal((await state()).sent.length, 1)
      await shot(page, 'after-send', width)
      await receipt.getByRole('link', { name: 'Open the conversation', exact: true }).click()
      await page.getByRole('link', { name: 'Sent from the Outbox. See why it was sent', exact: true }).waitFor()
      await page.goto(fixtureUrl(`/comms/outbox/${plough.id}?request=${initial.requestId}`))
      await page.getByRole('button', { name: 'Skip', exact: true }).click()
      await page.getByText('Every message has been answered.', { exact: false }).waitFor()
      await shot(page, 'queue-finished', width)

      await page.goto(fixtureUrl(`/comms/outbox/${crown.id}?view=sent`))
      await page.getByRole('link', { name: 'Open the conversation', exact: true }).waitFor()
      await shot(page, 'sent', width)
      await page.getByRole('link', { name: 'Open the conversation', exact: true }).click()
      await page.getByRole('link', { name: 'Sent from the Outbox. See why it was sent', exact: true }).waitFor()
      await shot(page, 'inbox-origin', width)
      await page.getByRole('link', { name: 'Sent from the Outbox. See why it was sent', exact: true }).click()
      await page.getByRole('link', { name: 'Open the conversation', exact: true }).waitFor()

      await page.goto(fixtureUrl(`/comms/outbox/${plough.id}?view=skipped`))
      await page.getByRole('button', { name: 'Review again', exact: true }).waitFor()
      await shot(page, 'skipped', width)
      await page.getByRole('button', { name: 'Review again', exact: true }).click()
      await page.getByRole('button', { name: 'Hide', exact: true }).click()
      await page.getByText('plough@example.test', { exact: true }).waitFor()
      await shot(page, 'brief-hidden', width)
      await page.getByRole('button', { name: 'Show', exact: true }).click()
      await page.getByRole('button', { name: 'Send back to agent…', exact: true }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Send back', exact: true }).click()
      await page.getByRole('dialog').getByText('Required', { exact: true }).waitFor()
      await page.getByRole('textbox', { name: 'What should change?', exact: false }).fill('Invite them to a tasting; no price.')
      await shot(page, 'send-back', width)
      const returned = page.waitForResponse(response => response.url().endsWith(`/${plough.id}/send-back`)
        && response.status() === 200)
      await page.getByRole('dialog').getByRole('button', { name: 'Send back', exact: true }).click()
      await returned
      await page.goto(fixtureUrl(`/comms/outbox/${plough.id}?view=with_agent`))
      await page.getByText('Invite them to a tasting; no price.', { exact: false }).waitFor()
      await shot(page, 'with-agent', width)
      assert.equal((await control('fail-rewrite')).status, 200)
      await page.getByRole('button', { name: 'Ask Rush Sales again', exact: true }).waitFor()
      assert.equal(await page.getByText('It returns to To review once rewritten', { exact: false }).count(), 0)
      await shot(page, 'rewrite-recovery', width)
      const retryStarted = page.waitForResponse(response => response.url().endsWith(`/${plough.id}/retry-rewrite`)
        && response.status() === 200)
      await page.getByRole('button', { name: 'Ask Rush Sales again', exact: true }).click()
      await retryStarted
      const countsUpdated = page.waitForResponse(async response => response.url().endsWith('/outbox/summary')
        && response.status() === 200 && (await response.json()).data.counts.with_agent === 0)
      const rewritten = await control('rewrite')
      assert.equal(rewritten.status, 200, await rewritten.text())
      await page.getByRole('textbox', { name: 'Text', exact: true }).waitFor()
      await countsUpdated
      await page.waitForFunction(id => document.querySelector('main')?.getAttribute('data-outbox-route')
        === `/comms/outbox/${id}`, plough.id)
      if (width === 1280) await page.getByRole('link', { name: 'With the agent', exact: true }).waitFor()
      assert.equal(await page.getByRole('textbox', { name: 'Text', exact: true }).inputValue(), 'Would you like to join a tasting?')
      await shot(page, 'rewritten', width)
      assert.equal((await state()).sent.length, 1, 'rewriting sends nothing')
      const sms = await control('sms').then(response => response.json())
      await page.goto(fixtureUrl(`/comms/outbox/${sms.itemId}?request=${sms.requestId}`))
      await page.getByRole('button', { name: 'Send text', exact: true }).waitFor()
      await page.getByTestId('sms-segments').waitFor()
      await shot(page, 'sms-review', width)
      const textSent = page.waitForResponse(response => response.url().endsWith(`/${sms.itemId}/send`)
        && response.status() === 200)
      await page.getByRole('button', { name: 'Send text', exact: true }).click()
      await textSent
      assert.equal((await state()).smsSent.length, 1)
      const credits = await control('credits').then(response => response.json())
      await page.goto(fixtureUrl(`/comms/outbox/${credits.itemId}?request=${credits.requestId}`))
      expectedCreditRefusal = `${ADMIN_URL}/api/comms/outbox/${credits.itemId}/send`
      const creditDenied = page.waitForResponse(response => response.url() === expectedCreditRefusal
        && response.status() === 402)
      await page.getByRole('button', { name: 'Send text', exact: true }).click()
      await creditDenied
      await page.getByRole('link', { name: 'Add credits', exact: true }).waitFor()
      assert.equal((await state()).smsSent.length, 1, 'a credit refusal never enters the provider')
      await page.reload()
      await page.getByRole('link', { name: 'Add credits', exact: true }).waitFor()
      await shot(page, 'sms-credit-recovery', width)
      assert.equal((await control('fund')).status, 200)
      const fundedSend = page.waitForResponse(response => response.url() === expectedCreditRefusal
        && response.status() === 200)
      await page.getByRole('button', { name: 'Send text', exact: true }).click()
      await fundedSend
      assert.equal((await state()).smsSent.length, 2)
      assert.equal((await control('fail-send')).status, 200)
      await page.goto(fixtureUrl(`/comms/outbox/${plough.id}`))
      await page.getByRole('button', { name: 'Send email', exact: true }).click()
      await page.getByText('We can’t tell whether this message arrived', { exact: false }).waitFor()
      assert.equal(await page.getByRole('button', { name: 'Send email', exact: true }).count(), 0)
      assert.equal(await page.getByText('rewrote this after', { exact: false }).count(), 0)
      if (width === 1280) await page.getByText('Delivery unconfirmed', { exact: true }).waitFor()
      await page.getByRole('link', { name: 'Open the conversation', exact: true }).waitFor()
      await shot(page, 'delivery-unknown', width)
      assert.equal((await control('settle-send')).status, 200)
      await page.getByText('Sent by', { exact: false }).waitFor()
      assert.equal((await state()).sent.length, 1, 'receipt reconciliation does not dispatch again')
      const large = await control('large').then(response => response.json())
      await page.goto(fixtureUrl(`/comms/outbox?request=${large.requestId}`))
      const rows = page.locator('aside a[href^="/comms/outbox/"]')
      await page.getByRole('button', { name: 'Load more', exact: true }).waitFor()
      assert.equal(await rows.count(), 50)
      await page.getByRole('button', { name: 'Load more', exact: true }).scrollIntoViewIfNeeded()
      await shot(page, 'pagination', width)
      await page.getByRole('button', { name: 'Load more', exact: true }).click()
      await page.waitForFunction(() => document.querySelectorAll('aside a[href^="/comms/outbox/"]').length === 70)
      assert.equal((await control('no-send')).status, 200)
      await page.goto(fixtureUrl(`/comms/outbox/${large.itemId}?request=${large.requestId}`))
      await page.getByText('This source can’t be opened.', { exact: true }).waitFor()
      assert.equal(await page.getByRole('link', { name: 'Brewery price sheet', exact: true }).count(), 0)
      assert.equal(await page.getByRole('button', { name: 'Send email', exact: true }).isDisabled(), true)
      await shot(page, 'review-without-send-permission', width)
      await page.getByRole('button', { name: 'Send back to agent…', exact: true }).click()
      const allWaiting = page.getByRole('checkbox')
      await allWaiting.check()
      await page.getByRole('textbox', { name: 'What should change?', exact: false }).fill('No prices; invite each pub to a tasting.')
      await shot(page, 'send-back-all', width)
      const bulkReturned = page.waitForResponse(response => response.url().endsWith(`/${large.itemId}/send-back`)
        && response.status() === 200)
      await page.getByRole('dialog').getByRole('button', { name: 'Send back', exact: true }).click()
      await bulkReturned
      assert.equal((await state()).items.filter(item => item.status === 'with_agent').length, 70)
      assert.deepEqual(errors, [])
    } catch (error) {
      await shot(page, 'failure', width)
      console.error(errors.join('\n'))
      console.error((await page.locator('body').innerText()).slice(0, 4000))
      throw error
    } finally {
      await context.close()
      await control('finish').catch(() => undefined)
      await Promise.race([api.exited, new Promise(done => setTimeout(done, 10_000))])
      await stopProcess(api)
    }
  }
  console.log(`Outbox live browser journey passed at 1280 and 390 px. Screenshots: ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
