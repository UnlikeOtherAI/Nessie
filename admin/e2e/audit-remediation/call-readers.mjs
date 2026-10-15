import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const USER = '20000000-0000-4000-8000-000000000001'
const CHANNEL = '30000000-0000-4000-8000-000000000001'
const CALL = '40000000-0000-4000-8000-000000000001'
const CALLER = '20000000-0000-4000-8000-000000000009'
const URI = 'https://meeting.example/session'
const output = resolve(homedir(), '.nessie/testing/admin-audit-20261014/call-readers')
const record = (name = 'Žofie Černá 🍵', revision = 1) => ({
  id: CALL, channelId: CHANNEL, channelName: 'Direct Message', startedById: CALLER,
  startedByDisplayName: name, startedAt: new Date().toISOString(), endedAt: null,
  invites: [{ userId: USER, displayName: name, state: 'ringing', respondedAt: null }], participants: [],
  meetingUri: URI, provider: 'jitsi', roomId: null, status: 'ringing', revision,
  ringExpiresAt: new Date(Date.now() + 90_000).toISOString(),
})
const incoming = (revision = 1) => ({ callId: CALL, channelId: CHANNEL, channelName: 'Copied DM label',
  caller: { id: CALLER, displayName: 'Copied event person', avatarUrl: 'https://stale-call.example/photo' },
  meetingUri: URI, expiresAt: new Date(Date.now() + 90_000).toISOString(), revision })
const terminal = () => ({ callId: CALL, channelId: CHANNEL, status: 'ended', meetingUri: URI, revision: 2 })
const server = await startAdmin({ reuseExisting: false }), browser = await launchBrowser()
const results = []
try {
  await mkdir(output, { recursive: true })
  assert((await fetch(ADMIN_URL).then((response) => response.text())).includes('@vite/client'))
  const run = async (name, width, scenario, query = '') => {
    if (process.env.CALL_READER_CASES && !process.env.CALL_READER_CASES.split(',').includes(name)) return
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB',
      timezoneId: 'UTC', reducedMotion: 'reduce' })
    const page = await context.newPage(), errors = [], reads = [], writes = [], staleRequests = []
    page.setDefaultTimeout(15_000)
    let reply = { data: null }, deferReads = false, deferWrites = false
    const pendingReads = [], pendingWrites = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('request', (request) => { if (request.url().includes('stale-call.example')) staleRequests.push(request.url()) })
    await page.addInitScript(() => {
      let controller
      const originalFetch = window.fetch.bind(window)
      const streams = [], audio = { starts: 0, stops: 0 }
      window.callReadSettled = 0
      window.callWriteSettled = 0
      window.fetch = async (input, options) => {
        if (String(input).includes('/api/events/stream')) {
          streams.push(Object.fromEntries(new Headers(options?.headers)))
          const body = new ReadableStream({ start(value) {
            controller = value
            options?.signal?.addEventListener('abort', () => { try { value.close() } catch { /* already closed */ } })
          } })
          return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
        }
        const response = await originalFetch(input, options)
        if (String(input).includes('/call') && (!options?.method || options.method === 'GET')) window.callReadSettled++
        if (options?.method && options.method !== 'GET') window.callWriteSettled++
        return response
      }
      class AudioContext {
        state = 'running'
        destination = {}
        resume() { return Promise.resolve() }
        close() { return Promise.resolve() }
        createGain() { return { gain: { value: 0 }, connect() {}, disconnect() {} } }
        createOscillator() {
          return { frequency: { value: 0 }, connect(gain) { return gain },
            start() { audio.starts++ }, stop() { audio.stops++ }, disconnect() {} }
        }
      }
      Object.assign(window, { AudioContext, callAudio: audio, callStreams: streams,
        emitCallFrame(id, event, data) {
          controller.enqueue(new TextEncoder().encode(`id: ${id}\nevent: ${event}\ndata: ${JSON.stringify({
            type: 'event', event, data, ts: new Date().toISOString(),
          })}\n\n`))
        } })
    })
    const fulfill = (route, response) => route.fulfill(response.status
      ? { status: response.status, json: { error: { code: 'REFUSED', message: 'Unavailable' } } }
      : { json: { data: response.data } })
    await context.route('**/api/**', async (route) => {
      const request = route.request(), path = new URL(request.url()).pathname
      if (path === `/api/channels/${CHANNEL}/call` && request.method() === 'GET') {
        reads.push(path)
        if (deferReads) { pendingReads.push(route); return }
        return fulfill(route, reply)
      }
      if (request.method() !== 'GET') {
        writes.push({ path, method: request.method(), body: request.postData() })
        if (deferWrites) { pendingWrites.push(route); return }
        return fulfill(route, { data: record('Copied mutation person') })
      }
      return fulfill(route, { data: null })
    })
    const emit = (id = '1', event = 'call.incoming', data = incoming()) =>
      page.evaluate(({ id, event, data }) => window.emitCallFrame(id, event, data), { id, event, data })
    const count = (kind) => page.evaluate((key) => window.callAudio[key], kind)
    const noDialog = async () => assert.equal(await page.getByRole('dialog').count(), 0)
    const absentCopied = async () => {
      assert(!/Copied event person|Copied DM label|Copied mutation person/.test(await page.locator('body').innerText()))
      assert.deepEqual(staleRequests, [])
    }
    // Route counts remain outside the page; poll with a bounded deadline.
    const waitFor = async (predicate) => {
      const deadline = Date.now() + 15_000
      while (!predicate()) {
        if (Date.now() > deadline) throw new Error(`Timed out: ${name}`)
        await new Promise((done) => setTimeout(done, 20))
      }
    }
    const releaseRead = async (response = reply) => {
      await waitFor(() => pendingReads.length > 0)
      const before = await page.evaluate(() => window.callReadSettled)
      await fulfill(pendingReads.shift(), response)
      await page.waitForFunction((before) => window.callReadSettled > before, before)
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
    }
    try {
      await page.goto(`${ADMIN_URL}/e2e/audit-remediation/index.html?mode=call-readers${query}`,
        { waitUntil: 'domcontentloaded', timeout: 180_000 })
      await page.getByRole('heading', { name: 'Call reader evaluation' }).waitFor()
      await page.waitForFunction(() => window.callStreams.length > 0)
      await page.getByRole('button', { name: 'Prime audio', exact: true }).click()
      await scenario({ page, emit, noDialog, absentCopied, count, reads, writes, pendingReads, pendingWrites,
        waitFor, releaseRead,
        setReply: (value) => { reply = value },
        holdReads: () => { deferReads = true }, holdWrites: () => { deferWrites = true },
        releaseWrite: async () => { await waitFor(() => pendingWrites.length > 0)
          await fulfill(pendingWrites.shift(), { data: record('Copied mutation person') })
          await page.waitForFunction(() => window.callWriteSettled > 0)
          await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))) },
        screenshot: (suffix) => page.screenshot({ path: resolve(output, `${width}-${name}-${suffix}.png`),
          fullPage: true, animations: 'disabled' }),
      })
      await absentCopied()
      assert.deepEqual(errors, [])
      results.push({ name, width, reads: reads.length, writes })
      console.log(`PASS ${width} ${name}`)
    } catch (error) {
      await page.screenshot({ path: resolve(output, `${width}-${name}-failure.png`), fullPage: true }).catch(() => {})
      throw new Error(`${width} ${name}: ${error.message}; page errors: ${JSON.stringify(errors)}`, { cause: error })
    } finally { await context.close() }
  }

  for (const width of [1280, 390]) for (const name of ['named', 'null']) {
    await run(name, width, async ({ page, emit, holdReads, reads, waitFor,
      noDialog, count, releaseRead, screenshot }) => {
      holdReads(); await emit(); await waitFor(() => reads.length === 1)
      await noDialog(); assert.equal(await count('starts'), 0)
      await releaseRead({ data: record(name === 'null' ? null : 'Žofie Černá 🍵') })
      const dialog = page.getByRole('dialog')
      await dialog.getByText(`${name === 'null' ? 'Unknown user' : 'Žofie Černá 🍵'} started a call`, { exact: true }).waitFor()
      assert.equal(await dialog.getByRole('link', { name: 'Accept', exact: true }).getAttribute('href'), URI)
      await page.waitForFunction(() => window.callAudio.starts === 1)
      await screenshot('incoming')
      await dialog.getByRole('button', { name: 'Decline', exact: true }).click()
      await page.getByRole('dialog').waitFor({ state: 'hidden' })
    })
    await run(`outgoing-${name}`, width, async ({ page, holdReads, reads, waitFor, releaseRead,
      noDialog, screenshot }) => {
      await waitFor(() => reads.length === 1)
      await page.getByRole('button', { name: 'Start or inspect call', exact: true }).waitFor()
      holdReads()
      await page.getByRole('button', { name: 'Start or inspect call', exact: true }).click()
      await waitFor(() => reads.length === 2); await noDialog()
      await releaseRead({ data: record(name === 'null' ? null : '李明') })
      await page.getByRole('dialog').waitFor()
      assert((await page.getByRole('dialog').innerText()).includes(name === 'null' ? 'Unknown user' : '李明'))
      assert((await page.getByRole('region', { name: 'Channel call' }).innerText()).includes(name === 'null' ? 'Unknown user' : '李明'))
      assert.equal(await page.getByRole('region', { name: 'Channel call' }).getByRole('link', { name: 'Join', exact: true })
        .getAttribute('href'), URI)
      await screenshot('caller')
      await page.getByRole('dialog').getByLabel('Close', { exact: true }).click()
      await page.getByRole('dialog').waitFor({ state: 'hidden' })
      await screenshot('banner')
    }, '&outgoing=1')
  }
  for (const status of [403, 404, 503, 'null']) await run(`refusal-${status}`, 390,
    async ({ page, emit, setReply, reads, waitFor, noDialog, count }) => {
      setReply(status === 'null' ? { data: null } : { status })
      await emit(); await waitFor(() => reads.length === 1)
      await page.waitForFunction(() => window.callReadSettled === 1)
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
      await noDialog(); assert.equal(await count('starts'), 0)
    })
  await run('terminal-read', 390, async ({ emit, holdReads, reads, waitFor, releaseRead, noDialog, count }) => {
    holdReads(); await emit(); await waitFor(() => reads.length === 1)
    await emit('2', 'call.updated', terminal())
    await releaseRead({ data: record('Old canonical person', 9) })
    await noDialog(); assert.equal(await count('starts'), 0)
  })
  await run('superseding-read', 390, async ({ page, emit, holdReads, reads, waitFor, pendingReads }) => {
    holdReads(); await emit(); await waitFor(() => reads.length === 1)
    await emit('2'); await waitFor(() => reads.length === 2)
    const first = pendingReads.shift(), second = pendingReads.shift()
    await second.fulfill({ json: { data: record('Fresh canonical person') } })
    await page.getByText('Fresh canonical person started a call', { exact: true }).waitFor()
    await first.fulfill({ json: { data: record('Old canonical person', 9) } })
    await page.waitForFunction(() => window.callReadSettled === 2)
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
    await page.getByText('Fresh canonical person started a call', { exact: true }).waitFor()
    assert(!(await page.locator('body').innerText()).includes('Old canonical person'))
  })
  for (const scope of ['account', 'team', 'session']) await run(`scope-${scope}`, 390,
    async ({ page, emit, holdReads, reads, waitFor, releaseRead, noDialog, count }) => {
      holdReads(); await emit(); await waitFor(() => reads.length === 1)
      await page.getByRole('button', { name: `Switch ${scope}`, exact: true }).click()
      await releaseRead({ data: record('Old canonical person') })
      await noDialog(); assert.equal(await count('starts'), 0)
    })
  await run('replay', 390, async ({ page, emit, setReply, holdReads, reads, waitFor, noDialog, releaseRead, count }) => {
    setReply({ data: record() }); await emit()
    await page.getByRole('dialog').waitFor()
    await page.getByRole('button', { name: 'Renew connection', exact: true }).evaluate((element) => element.click())
    await page.waitForFunction(() => window.callStreams?.at(-1)?.['last-event-id'] === '1')
    holdReads(); await emit('2'); await waitFor(() => reads.length === 2)
    await noDialog(); assert.equal(await count('stops'), 1)
    await releaseRead({ data: record(null) })
    await page.getByText('Unknown user started a call', { exact: true }).waitFor()
  })
  await run('same-event-refusal', 390, async ({ page, emit, holdReads, reads, waitFor, pendingReads,
    noDialog, count, screenshot }) => {
    holdReads(); await emit(); await waitFor(() => reads.length === 1)
    await page.getByRole('button', { name: 'Renew connection', exact: true }).click()
    await page.waitForFunction(() => window.callStreams?.at(-1)?.['last-event-id'] === '1')
    await emit(); await waitFor(() => reads.length === 2)
    const first = pendingReads.shift(), second = pendingReads.shift()
    await second.fulfill({ status: 403, json: { error: { code: 'REFUSED', message: 'Unavailable' } } })
    await page.waitForFunction(() => window.callReadSettled === 1)
    await first.fulfill({ json: { data: record('Old canonical person', 9) } })
    await page.waitForFunction(() => window.callReadSettled === 2)
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
    await noDialog(); assert.equal(await count('starts'), 0)
    await screenshot('settled')
  })
  for (const intent of ['Incoming link', 'Accept link']) await run(`url-same-event-${intent}`, 390,
    async ({ page, emit, setReply, holdReads, reads, waitFor, pendingReads, noDialog, count, writes, screenshot }) => {
      setReply({ data: null }); await emit(); await waitFor(() => reads.length === 1)
      await page.waitForFunction(() => window.callReadSettled === 1)
      holdReads(); await page.getByRole('button', { name: intent, exact: true }).click()
      await waitFor(() => reads.length === 2)
      await page.getByRole('button', { name: 'Renew connection', exact: true }).click()
      await page.waitForFunction(() => window.callStreams?.at(-1)?.['last-event-id'] === '1')
      await emit(); await waitFor(() => reads.length === 3)
      const olderUrl = pendingReads.shift(), newerReplay = pendingReads.shift()
      await newerReplay.fulfill({ status: 403, json: { error: { code: 'REFUSED', message: 'Unavailable' } } })
      await page.waitForFunction(() => window.callReadSettled === 2)
      await olderUrl.fulfill({ json: { data: record('Old URL canonical person', 9) } })
      await page.waitForFunction(() => window.callReadSettled === 3)
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
      await noDialog(); assert.equal(await count('starts'), 0); assert.equal(writes.length, 0)
      await screenshot('settled')
    })
  for (const intent of ['Incoming link', 'Accept link']) await run(`intent-${intent}`, 390,
    async ({ page, emit, holdReads, reads, waitFor, releaseRead, noDialog, writes }) => {
      holdReads(); await page.getByRole('button', { name: intent, exact: true }).click()
      await waitFor(() => reads.length === 1)
      await emit('1', 'call.updated', terminal())
      await releaseRead({ data: record() }); await noDialog(); assert.equal(writes.length, 0)
    })
  await run('intent-superseding', 390, async ({ page, emit, holdReads, reads, waitFor, pendingReads }) => {
    holdReads(); await page.getByRole('button', { name: 'Incoming link', exact: true }).click()
    await waitFor(() => reads.length === 1)
    await emit(); await waitFor(() => reads.length === 2)
    const first = pendingReads.shift(), second = pendingReads.shift()
    await second.fulfill({ json: { data: record('Fresh canonical person') } })
    await page.getByText('Fresh canonical person started a call', { exact: true }).waitFor()
    await first.fulfill({ json: { data: record('Old canonical person', 9) } })
    await page.waitForFunction(() => window.callReadSettled === 2)
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
    assert(!(await page.locator('body').innerText()).includes('Old canonical person'))
  })
  for (const action of ['Accept', 'Decline']) await run(`late-${action}`, 390,
    async ({ page, emit, setReply, holdWrites, writes, waitFor, releaseWrite, noDialog }) => {
      setReply({ data: record() }); await emit(); await page.getByRole('dialog').waitFor()
      holdWrites()
      if (action === 'Accept') await page.getByRole('link', { name: action, exact: true })
        .evaluate((element) => { element.addEventListener('click', (event) => event.preventDefault(), { once: true }) })
      await page.getByRole(action === 'Accept' ? 'link' : 'button', { name: action, exact: true }).click()
      await waitFor(() => writes.length === 1)
      await page.getByRole('button', { name: 'Switch session', exact: true }).evaluate((element) => element.click())
      await noDialog(); await releaseWrite(); await noDialog()
    })
  for (const muted of ['focus', 'quiet']) await run(`muted-${muted}`, 390,
    async ({ page, emit, setReply, count }) => {
      setReply({ data: record() }); await emit(); await page.getByRole('dialog').waitFor()
      assert.equal(await count('starts'), 0)
    }, `&muted=${muted}`)
  await run('local', 390, async ({ page, emit, reads }) => {
    await emit(); await page.getByText('Copied event person started a call', { exact: true }).waitFor()
    assert.equal(reads.length, 0); await page.waitForFunction(() => window.callAudio.starts === 1)
    // Local copied names are still authoritative; remove the dialog before the common UOA-only assertion.
    await page.getByRole('button', { name: 'Decline', exact: true }).click()
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
  }, '&provider=local')
  await writeFile(resolve(output, process.env.CALL_READER_CASES ? 'focused-results.json' : 'results.json'), JSON.stringify(results, null, 2))
  console.log(`${results.length} focused call reader cases passed`)
} finally { await browser.close(); await stopProcess(server) }
