import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, API_PORT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { makeMe } from '../live-entitlements/data.ts'

const channelId = '55555555-5555-4555-8555-555555555555'
const organizationId = '10000000-0000-4000-8000-000000000001'
const anotherProjectId = '99999999-9999-4999-8999-999999999999'
const anotherTeamId = '88888888-8888-4888-8888-888888888888'
const callerId = '66666666-6666-4666-8666-666666666666'
const callId = '77777777-7777-4777-8777-777777777777'
const currentUserId = '10000000-0000-4000-8000-000000000001'
const liveName = 'Current UOA caller'
const startedAt = new Date().toISOString()
const expiresAt = new Date(Date.now() + 60_000).toISOString()
const incoming = {
  callId,
  channelId,
  channelName: 'Authority review room',
  caller: { avatarUrl: null, displayName: null, id: callerId },
  meetingUri: 'https://meet.example.test/call/authority-review',
  expiresAt,
  revision: 1,
}
const liveCall = {
  id: callId,
  channelId,
  channelName: incoming.channelName,
  roomId: null,
  provider: 'jitsi',
  meetingUri: incoming.meetingUri,
  status: 'ringing',
  startedById: callerId,
  startedByDisplayName: liveName,
  startedAt,
  ringExpiresAt: expiresAt,
  endedAt: null,
  revision: 1,
  participants: [],
  invites: [{ userId: currentUserId, displayName: 'Fixture reader', state: 'ringing', respondedAt: null }],
}
const parent = resolve(process.env.INCOMING_CALL_EVIDENCE_DIR
  ?? resolve(homedir(), '.nessie/testing/incoming-call-profile-20261016'))
await mkdir(parent, { recursive: true })
const output = await mkdtemp(resolve(parent, 'run-'))
console.log(`Evidence: ${output}`)
const unexpected = []
let streamConnections = 0
let callReads = 0
const switchRequests = []
let sentRing = false
const heldCallReads = new Set()
let holdCallRead = true
const releaseCallReads = () => {
  holdCallRead = false
  for (const release of heldCallReads) release()
  heldCallReads.clear()
}
const json = (response, data, status = 200) => {
  if (response.destroyed) return
  response.writeHead(status, { 'content-type': 'application/json' })
  response.end(JSON.stringify(status < 400 ? { data } : { error: { message: 'Unexpected fixture request' } }))
}
const waitFor = async (predicate, message) => {
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    if (predicate()) return
    await new Promise((done) => setTimeout(done, 25))
  }
  throw new Error(message)
}
const server = createServer(async (request, response) => {
  const path = new URL(request.url, 'http://fixture').pathname
  if (path === '/api/auth/me' && request.method === 'GET') {
    sentRing = false
    return json(response, makeMe('member'))
  }
  if (path === '/api/auth/switch-context' && request.method === 'POST') {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    switchRequests.push(body)
    const me = makeMe('member')
    return json(response, {
      token: 'incoming-call-profile-switched-fixture',
      me: {
        ...me,
        context: { ...me.context, projectId: anotherProjectId, teamId: anotherTeamId },
        memberships: me.memberships.map((membership) => ({
          ...membership,
          projects: [{ projectId: anotherProjectId, teams: [{ teamId: anotherTeamId, organizationWide: false }] }],
        })),
      },
    })
  }
  if (path === '/api/events/stream' && request.method === 'GET') {
    streamConnections += 1
    response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
    if (!sentRing) {
      sentRing = true
      response.write(`id: 1\nevent: call.incoming\ndata: ${JSON.stringify({
        type: 'event', event: 'call.incoming', data: incoming, ts: startedAt,
      })}\n\n`)
    }
    return
  }
  if (path === `/api/channels/${channelId}/call` && request.method === 'GET') {
    callReads += 1
    if (holdCallRead) await new Promise((done) => { heldCallReads.add(done) })
    return json(response, liveCall)
  }
  unexpected.push({ method: request.method, path })
  return json(response, null, 404)
})

await assertFreshServersAvailable()
let admin, browser
try {
  await new Promise((done) => server.listen(API_PORT, '127.0.0.1', done))
  admin = await startAdmin({ reuseExisting: false })
  browser = await launchBrowser()
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-GB',
    reducedMotion: 'reduce', timezoneId: 'UTC' })
  const errors = []
  let activePage
  try {
    await context.addInitScript(() => {
      const token = 'incoming-call-profile-fixture'
      localStorage.setItem('nessie.admin.token', token)
      localStorage.setItem('nessie.admin.token-mode', JSON.stringify({ token, mode: 'renewable' }))
    })
    const page = await context.newPage()
    activePage = page
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(`${ADMIN_URL}/e2e/incoming-call/index.html`, { waitUntil: 'domcontentloaded' })
    await page.getByText('Unknown user started a call', { exact: true }).waitFor()
    await page.getByRole('heading', { name: 'Incoming call', exact: true }).waitFor()
    await waitFor(() => callReads === 1, 'the ring did not request the current call record')
    assert.equal(callReads, 1, 'the durable null-profile ring triggered the live call read')
    await page.screenshot({ path: resolve(output, 'durable-null-profile-ring.png'), fullPage: true })

    releaseCallReads()
    await page.getByText(`${liveName} started a call`, { exact: true }).waitFor()
    assert.equal(streamConnections >= 1, true)
    assert.deepEqual(errors, [])
    assert.deepEqual(unexpected, [])
    await page.screenshot({ path: resolve(output, 'current-live-profile.png'), fullPage: true })
    await page.close()

    holdCallRead = true
    sentRing = false
    const switchedContext = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-GB',
      reducedMotion: 'reduce', timezoneId: 'UTC' })
    try {
      await switchedContext.addInitScript(() => {
        const token = 'incoming-call-profile-fixture'
        localStorage.setItem('nessie.admin.token', token)
        localStorage.setItem('nessie.admin.token-mode', JSON.stringify({ token, mode: 'renewable' }))
      })
      const switchedPage = await switchedContext.newPage()
      activePage = switchedPage
      switchedPage.on('pageerror', (error) => errors.push(error.message))
      const readsBeforeSwitch = callReads
      await switchedPage.goto(`${ADMIN_URL}/e2e/incoming-call/index.html`, { waitUntil: 'domcontentloaded' })
      await switchedPage.getByText('Unknown user started a call', { exact: true }).waitFor()
      await waitFor(() => callReads > readsBeforeSwitch, 'the second ring did not request its current call record')
      await switchedPage.keyboard.press('Escape')
      await switchedPage.getByRole('dialog').waitFor({ state: 'hidden' })
      await switchedPage.getByRole('button', { name: 'Switch selected team', exact: true }).click()
      await switchedPage.getByText(anotherTeamId, { exact: true }).waitFor()
      assert.deepEqual(switchRequests, [{ organizationId, projectId: anotherProjectId, teamId: anotherTeamId }],
        'the fixture switches through the authenticated context endpoint')
      await switchedPage.getByRole('dialog').waitFor({ state: 'hidden' })
      releaseCallReads()
      await switchedPage.waitForTimeout(150)
      assert.equal(await switchedPage.getByRole('dialog').count(), 0,
        'a held old-team profile read cannot restore a ring after the same user switches teams')
      assert.deepEqual(errors, [])
      await switchedPage.screenshot({ path: resolve(output, 'same-user-team-switch-fences-ring.png'), fullPage: true })
    } finally {
      releaseCallReads()
      await switchedContext.close()
    }
    await writeFile(resolve(output, 'results.json'), JSON.stringify({
      callReads, errors, liveName, streamConnections, switchRequests, unexpected,
    }, null, 2))
    console.log(`Incoming call live-profile journey passed: ${output}`)
  } catch (error) {
    await writeFile(resolve(output, 'failure.json'), JSON.stringify({
      error: String(error), callReads, streamConnections, switchRequests, unexpected, errors,
      body: await activePage?.locator('body').innerText().catch(() => null),
      serverOutput: admin.output(),
    }, null, 2))
    throw error
  } finally {
    releaseCallReads()
    await context.close()
  }
} finally {
  try { await browser?.close() }
  finally {
    try { if (admin) await stopProcess(admin) }
    finally { await new Promise((done) => server.close(done)) }
  }
}
