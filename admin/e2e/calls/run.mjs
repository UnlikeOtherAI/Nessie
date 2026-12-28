import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { REPO_ROOT, API_PORT, API_URL } from '../navigation/lib/config.mjs'
import { administrationFixture, ids } from '../organization-admin/fixtures.mjs'

const output = resolve(process.env.NESSIE_IDENTITY_READER_ARTIFACTS_DIR || resolve(REPO_ROOT, 'e2e/screenshots/call-identity'))
await mkdir(output, { recursive: true })
const server = await startAdmin()
const browser = await chromium.launch({ headless: true })
const callId = '11111111-1111-4111-8111-000000000401'
const channelId = '11111111-1111-4111-8111-000000000008'
const callerId = '11111111-1111-4111-8111-000000000402'
const secondCall = '11111111-1111-4111-8111-000000000403'
const secondChannel = '11111111-1111-4111-8111-000000000009'
let advanceQueue
// Keep the SSE connection open, as production does. A completed mock response
// exercises connection-outage recovery instead of a person's call interaction.
const streamServer = createServer((request, response) => {
  response.setHeader('access-control-allow-origin', adminUrl)
  response.setHeader('access-control-allow-headers', 'authorization,content-type,last-event-id')
  if (request.method === 'OPTIONS') { response.writeHead(204); response.end(); return }
  if (request.url === '/health') { response.writeHead(200); response.end('ok'); return }
  response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
  response.flushHeaders()
  const mode = new URL(request.url, API_URL).searchParams.get('mode')
  const event = { type: 'event', event: 'call.incoming', ts: new Date().toISOString(),
    data: { callId, channelId, revision: 1 } }
  response.write(`id: 17\nevent: call.incoming\ndata: ${JSON.stringify(event)}\n\n`)
  if (mode === 'overlap' || mode === 'after-answer') advanceQueue = () => {
    response.write(`id: 18\nevent: call.incoming\ndata: ${JSON.stringify({
      ...event, data: { callId: secondCall, channelId: secondChannel, revision: 1 },
    })}\n\n`)
    response.write(`id: 19\nevent: call.updated\ndata: ${JSON.stringify({
      ...event, event: 'call.updated', data: { callId, channelId, revision: 2, status: 'cancelled' },
    })}\n\n`)
  }
  if (mode === 'cancel-race') response.write(`id: 18\nevent: call.updated\ndata: ${JSON.stringify({
    type: 'event', event: 'call.updated', ts: new Date().toISOString(),
    data: { callId, channelId, revision: 2, status: 'cancelled' },
  })}\n\n`)
  const heartbeat = setInterval(() => response.write(': heartbeat\n\n'), 10_000)
  request.on('close', () => clearInterval(heartbeat))
})
await new Promise((resolve, reject) => {
  streamServer.once('error', reject)
  streamServer.listen(API_PORT, '127.0.0.1', resolve)
})
assert.equal(await fetch(`${API_URL}/health`).then(response => response.text()), 'ok')
try {
  await warmAdmin(browser, '/admin/organisation?tab=profile')
  for (const width of [390, 1280]) {
    for (const mode of ['live', 'overlap', 'after-answer', 'unavailable', 'cancel-race']) {
      console.log(`${width}: ${mode}`)
      const queued = mode === 'overlap' || mode === 'after-answer'
      const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
      await context.addInitScript(() => localStorage.setItem('nessie.admin.token', 'call-recipient-fixture'))
      const base = administrationFixture('owner', { source: 'provider' })
      let reads = 0
      let actions = 0
      let releaseDecline
      const pendingDecline = new Promise(resolve => { releaseDecline = resolve })
      await context.route('**/api/**', async route => {
        const request = route.request()
        const path = new URL(request.url()).pathname
        if (path === '/api/v1/messaging/events/stream') return route.continue({
          url: `${API_URL}/api/v1/messaging/events/stream?mode=${mode}`,
        })
        const second = queued && path === `/api/v1/messaging/channels/${secondChannel}/call`
        if (second || path === `/api/v1/messaging/channels/${channelId}/call`) {
          reads++
          if (mode === 'unavailable') return route.fulfill({ status: 503,
            json: { error: { code: 'UOA_PEOPLE_UNAVAILABLE', message: 'Unavailable' } } })
          if (mode === 'cancel-race') await new Promise(resolve => setTimeout(resolve, 400))
          return route.fulfill({ json: { data: { id: second ? secondCall : callId,
            channelId: second ? secondChannel : channelId, channelName: second ? 'Research' : 'Design', roomId: null,
            provider: 'jitsi', meetingUri: 'https://meet.example/room', status: 'ringing', startedById: callerId,
            startedByDisplayName: null, startedAt: new Date().toISOString(),
            ringExpiresAt: new Date(Date.now() + 600_000).toISOString(), endedAt: null, revision: 1,
            participants: [], invites: [{ userId: ids.user, displayName: null, state: 'ringing', respondedAt: null }] } } })
        }
        if (queued && path === `/api/v1/messaging/calls/${secondCall}/decline`) {
          actions++
          return route.fulfill({ json: { data: {} } })
        }
        if (path === `/api/v1/messaging/calls/${callId}/decline`) {
          actions++
          if (mode === 'after-answer') return route.fulfill({ status: 409,
            json: { error: { code: 'CALL_NO_LONGER_RINGING', message: 'Invitation closed' } } })
          if (actions === 1) {
            await pendingDecline
            return route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Unavailable' } } })
          }
          return route.fulfill({ json: { data: {} } })
        }
        return base.respond(route)
      })
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      await page.routeWebSocket('**/api/v1/messaging/activity*', socket => socket.onMessage(() => {}))
      const read = page.waitForResponse(response => new URL(response.url()).pathname === `/api/v1/messaging/channels/${channelId}/call`)
      await page.goto(`${adminUrl}/admin/organisation?tab=profile`, { waitUntil: 'domcontentloaded', timeout: 120_000 })
      await read
      await page.waitForFunction(() => document.readyState === 'complete')
      if (mode === 'after-answer') {
        const dialog = page.getByRole('dialog', { name: 'Incoming call', exact: true })
        await dialog.getByRole('button', { name: 'Decline', exact: true }).click()
        const missed = page.getByRole('dialog', { name: 'Call missed', exact: true })
        await missed.getByRole('link', { name: 'Join call', exact: true }).waitFor()
        advanceQueue()
        await missed.waitFor({ state: 'hidden' })
        await dialog.getByText(/Research/).waitFor()
        await dialog.getByRole('button', { name: 'Decline', exact: true }).click()
        await dialog.waitFor({ state: 'hidden' })
        assert.equal(actions, 2)
      } else if (mode === 'overlap') {
        const dialog = page.getByRole('dialog', { name: 'Incoming call', exact: true })
        await dialog.getByText(/Design/).waitFor()
        const decline = dialog.getByRole('button', { name: 'Decline', exact: true })
        const first = page.waitForRequest(request => request.url().endsWith(`/calls/${callId}/decline`))
        await decline.click()
        await first
        advanceQueue()
        await dialog.getByText(/Research/).waitFor()
        assert.ok(await decline.isEnabled(), 'the first response cannot block a different invitation')
        const late = page.waitForResponse(response => response.url().endsWith(`/calls/${callId}/decline`))
        releaseDecline()
        await late
        await decline.click()
        await dialog.waitFor({ state: 'hidden' })
        assert.equal(actions, 2)
      } else if (mode === 'live') {
        const dialog = page.getByRole('dialog', { name: 'Incoming call', exact: true })
        await dialog.getByText(/Unknown user/).waitFor({ timeout: 30_000 })
        assert.ok(reads > 0, 'a content-free signal must fetch current recipient details')
        assert.equal(await dialog.getByRole('link', { name: 'Accept', exact: true }).getAttribute('href'),
          'https://meet.example/room')
        await page.screenshot({ path: resolve(output, `incoming-unavailable-name-${width}.png`) })
        const decline = dialog.getByRole('button', { name: 'Decline', exact: true })
        await decline.click()
        const accept = dialog.getByRole('button', { name: 'Accept', exact: true })
        await accept.waitFor()
        assert.ok(await accept.isDisabled() && await decline.isDisabled())
        assert.equal(await dialog.getByRole('link').count(), 0, 'no active meeting link during a decline')
        releaseDecline()
        await dialog.getByRole('alert').filter({ hasText: 'Could not update the call.' }).waitFor()
        assert.equal(await dialog.getByRole('link').count(), 0)
        await decline.click()
        await dialog.waitFor({ state: 'hidden' })
        assert.equal(actions, 2)
      } else {
        await page.waitForTimeout(1200)
        assert.ok(reads > 0)
        assert.equal(await page.getByRole('dialog', { name: 'Incoming call', exact: true }).count(), 0,
          'an outage or a newer cancellation cannot reveal stale call details')
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      assert.deepEqual(errors, [])
      await context.close()
    }
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    await context.route('**/api/**', route => route.fulfill({ json: { data: [] } }))
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => { errors.push(error.message); console.log(error.message) })
    await page.goto(`${adminUrl}/e2e/calls/index.html`)
    const dialog = page.getByRole('dialog', { name: 'Call started', exact: true })
    await dialog.getByText('Unknown user', { exact: true }).waitFor()
    await dialog.getByText('Waiting for response', { exact: true }).waitFor()
    await page.screenshot({ path: resolve(output, `caller-unavailable-name-${width}.png`) })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    await dialog.getByRole('button', { name: 'Cancel call', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    await page.getByText('Unknown user started a call', { exact: true }).waitFor()
    await page.getByRole('link', { name: 'Join', exact: true }).waitFor()
    await page.getByText('Call missed', { exact: true }).waitFor()
    assert.equal((await page.locator('body').innerText()).includes('Historical copied name'), false)
    await page.screenshot({ path: resolve(output, `banner-unavailable-name-${width}.png`) })
    for (const [mode, label] of [['start-cancel', 'Cancel call'], ['start-end', 'End call']]) {
      await page.goto(`${adminUrl}/e2e/calls/index.html?scenario=${mode}`)
      const start = page.getByRole('button', { name: 'Start a call' })
      await start.click()
      const finish = dialog.getByRole('button', { name: label, exact: true })
      await finish.click()
      await dialog.getByRole('alert').waitFor()
      await dialog.getByRole('button', { name: 'Close', exact: true }).last().click()
      await page.getByRole('link', { name: 'Join', exact: true }).waitFor()
      await page.getByRole('button', { name: 'Join call', exact: true }).click()
      await dialog.waitFor()
      assert.equal(await dialog.getByRole('alert').count(), 0)
      await finish.click()
      await dialog.waitFor({ state: 'hidden' })
      await start.waitFor({ timeout: 3000 })
      assert.equal(await page.getByRole('link', { name: 'Join', exact: true }).count(), 0)
    }
    await page.goto(`${adminUrl}/e2e/calls/index.html?scenario=start-refresh`)
    const startCall = page.getByRole('button', { name: 'Start a call' })
    await startCall.click()
    await dialog.getByRole('button', { name: 'Close', exact: true }).last().click()
    await page.getByRole('button', { name: 'Join call', exact: true }).click()
    await dialog.getByRole('button', { name: 'End call', exact: true }).click()
    await dialog.waitFor({ state: 'hidden', timeout: 3000 })
    await startCall.waitFor({ timeout: 3000 })
    assert.equal(await page.getByRole('link', { name: 'Join', exact: true }).count(), 0)
    await page.goto(`${adminUrl}/e2e/calls/index.html?scenario=start-replaced`)
    await page.getByRole('button', { name: 'Start a call' }).click()
    await dialog.getByRole('button', { name: 'End call', exact: true }).click()
    await dialog.waitFor({ state: 'hidden', timeout: 3000 })
    const replacement = page.getByRole('link', { name: 'Join', exact: true })
    assert.equal(await replacement.getAttribute('href'), 'https://meet.example/replacement')
    await page.getByRole('button', { name: 'Join call', exact: true }).click()
    assert.equal(await dialog.getByRole('link', { name: 'Join call' }).getAttribute('href'),
      'https://meet.example/replacement')
    assert.equal(await dialog.getByRole('alert').count(), 0)
    await page.goto(`${adminUrl}/e2e/calls/index.html?scenario=start-accepted`)
    await page.getByRole('button', { name: 'Join call', exact: true }).click()
    await dialog.getByRole('button', { name: 'End call', exact: true }).waitFor()
    assert.equal(context.pages().length, 1, 'opening call controls should not launch the meeting')
    await page.goto(`${adminUrl}/e2e/calls/index.html?scenario=start-declined`)
    const join = page.getByRole('link', { name: 'Join call', exact: true })
    await join.waitFor()
    assert.equal(await join.getAttribute('href'), 'https://meet.example/room')
    assert.equal(await dialog.count(), 0)
    const microsoft = '/admin/apps/integrations/microsoft-365'
    for (const [mode, text, path, label] of [
      ['start-google', 'More than one Google account is connected.', '/settings/accounts', 'Connected accounts'],
      ['start-microsoft', 'More than one Microsoft account is connected.', microsoft, 'Manage Microsoft 365'],
      ['start-google-missing', 'Connect Google before starting', '/settings/accounts', 'Connect Google'],
      ['start-microsoft-missing', 'Connect Microsoft before starting', microsoft, 'Connect Microsoft'],
      ['start-teams', 'Microsoft Teams could not create a link.', microsoft, 'Connect Microsoft'],
      ['start-offline', 'Unable to start a call right now. Try again.', null, null],
    ]) {
      await page.goto(`${adminUrl}/e2e/calls/index.html?scenario=${mode}`)
      await page.getByRole('button', { name: 'Start a call' }).click()
      const refusal = page.getByRole('dialog', { name: 'Couldn’t start call', exact: true })
      await refusal.getByText(text, { exact: false }).waitFor()
      const connection = refusal.getByRole('link')
      if (path) {
        assert.equal(await connection.count(), 1)
        assert.equal(await refusal.getByRole('link', { name: label, exact: true }).getAttribute('href'), path)
      } else assert.equal(await connection.count(), 0)
      await refusal.getByRole('button', { name: 'Close', exact: true }).last().click()
      await refusal.waitFor({ state: 'hidden' })
    }
    await page.goto(`${adminUrl}/e2e/calls/index.html?scenario=accept`)
    const retry = page.getByRole('dialog', { name: 'Couldn’t accept call' })
    await retry.getByRole('button', { name: 'Accept', exact: true }).click()
    await page.getByRole('dialog', { name: 'Call is open' }).waitFor()
    assert.equal(context.pages().length, 1, 'retrying an answer must not open another meeting')
    await page.clock.install()
    await page.goto(`${adminUrl}/e2e/calls/index.html?scenario=expires`)
    const ring = page.getByRole('dialog', { name: 'Incoming call' })
    await ring.waitFor()
    await page.clock.fastForward(9000)
    await ring.waitFor({ state: 'hidden' })
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log('Calls identity, response recovery and notification expiry passed at 390/1280')
} finally {
  await browser.close()
  streamServer.closeAllConnections()
  await new Promise(resolve => streamServer.close(resolve))
  await server.stop()
}
