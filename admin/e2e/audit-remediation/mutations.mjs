import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, API_PORT, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const ID = '10000000-0000-4000-8000-000000000001'
const now = '2026-10-14T12:00:00.000Z'
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="teal"/></svg>'
const evidenceRoot = resolve(process.env.ADMIN_AUDIT_EVIDENCE_DIR
  ?? resolve(homedir(), '.nessie/testing/admin-mutations-delivery-20261015'))
await mkdir(evidenceRoot, { recursive: true })
const output = await mkdtemp(resolve(evidenceRoot, 'run-'))
console.log(`Evidence: ${output}`)
const state = { writes: [], objectReads: [], campaign: null, held: null }
let newsReads = 0
let project = { id: ID, organizationId: ID, name: 'Project', description: null, visibility: 'public',
  avatarAttachmentId: null, avatarEmoji: null, memberCount: 1, createdAt: now }
let column = { id: ID, name: 'Todo', category: 'todo', position: 0, stateBindings: [], iconEmoji: null }
const readBody = async (request) => {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  return JSON.parse(Buffer.concat(chunks).toString() || '{}')
}
const json = (response, data, status = 200) => {
  response.writeHead(status, { 'content-type': 'application/json' })
  response.end(JSON.stringify(status < 400 ? { data } : { error: { message: 'Fixture refusal' } }))
}
const waitFor = async (predicate, label) => {
  const deadline = Date.now() + 15_000
  while (!await predicate()) {
    if (Date.now() > deadline) throw new Error(`Timed out: ${label}`)
    await new Promise((done) => setTimeout(done, 20))
  }
}
const release = () => { const callback = state.held; state.held = null; callback?.() }
await assertFreshServersAvailable()
const objectServer = createServer((request, response) => {
  state.objectReads.push({ path: request.url })
  response.writeHead(200, { 'content-type': 'text/html' }); response.end('<p>Untrusted frame</p>')
})
let signedOrigin = ''
const server = createServer(async (request, response) => {
  const path = new URL(request.url, 'http://fixture').pathname
  if (path === '/api/v1/billing-platform/news') return json(response, { notificationsMuted: false, unreadCount: 1, articles: [{
    id: ID, title: 'Announcement video', body: 'An intended video embed', imageUrl: '/approved-picture.svg',
    youtubeUrl: 'https://www.youtube.com/watch?v=fixture', youtubeId: 'fixture', publicationVersion: 1,
    publishedAt: now, createdAt: now, updatedAt: now,
  }] })
  if (path === '/api/v1/billing-platform/news/read') {
    assert.equal(request.method, 'POST')
    assert.deepEqual(await readBody(request), { throughVersion: 1 })
    newsReads += 1
    return json(response, { readThrough: 1 })
  }
  if (path === '/api/v1/tasks/projects' && request.method === 'GET') return json(response, [project])
  if (path === `/api/v1/tasks/projects/${ID}` && request.method === 'PATCH') {
    const patch = await readBody(request); state.writes.push(patch); project = { ...project, ...patch }
    return json(response, project)
  }
  if (path.endsWith('/boards') && request.method === 'GET') return json(response, [{ id: ID, columns: [column] }])
  if (path.endsWith(`/columns/${ID}`)) {
    const patch = await readBody(request); state.writes.push(patch)
    if (state.writes.length === 1) await new Promise((done) => { state.held = done })
    column = { ...column, ...patch }; return json(response, column)
  }
  if (path.includes('/newsletter/campaigns/') && request.method === 'PATCH') {
    const patch = await readBody(request); state.writes.push(patch)
    if (state.writes.length === 1) await new Promise((done) => { state.held = done })
    return json(response, { ...state.campaign, ...patch })
  }
  if (path === '/api/rollback') {
    state.writes.push(await readBody(request)); await new Promise((done) => { state.held = done })
    return json(response, null, 403)
  }
  if (path.startsWith('/api/attachments/')) {
    response.writeHead(200, { 'content-type': 'image/svg+xml' }); return response.end(SVG)
  }
  if (path === '/csp-proof') {
    const config = await readFile(resolve(REPO_ROOT, 'infrastructure/docker/admin-nginx.conf'), 'utf8')
    const csp = /set\s+\$csp\s+"([^"]+)"/.exec(config)[1]
    response.writeHead(200, { 'content-type': 'text/html', 'content-security-policy': csp })
    return response.end(`<iframe title="announcement" src="https://www.youtube-nocookie.com/embed/fixture"></iframe>
      <iframe title="untrusted" src="${signedOrigin}/evil"></iframe>`)
  }
  return json(response, [], 404)
})

let admin, browser
try {
  await new Promise((done) => objectServer.listen(0, '127.0.0.1', done))
  signedOrigin = `http://127.0.0.1:${objectServer.address().port}`
  await new Promise((done) => server.listen(API_PORT, '127.0.0.1', done))
  admin = await startAdmin({ reuseExisting: false })
  browser = await launchBrowser()
  const health = await fetch(ADMIN_URL), html = await health.text()
  assert.equal(health.status, 200); assert(html.includes('@vite/client'))
  await writeFile(resolve(output, 'health.json'), JSON.stringify({ status: health.status, viteClient: true }))
  for (const width of [1280, 390]) {
    const errors = []
    const formContext = await browser.newContext({ viewport: { width, height: 900 } })
    try {
      await formContext.addInitScript(() => localStorage.setItem('nessie.admin.token', 'audit-fixture'))
      const page = await formContext.newPage()
      page.on('pageerror', (error) => errors.push(error.message))
      const open = async (mode) => {
        release(); state.writes = []
        await page.goto(`${ADMIN_URL}/e2e/audit-remediation/mutations.html?mode=${mode}`, { waitUntil: 'domcontentloaded' })
      }
      const shot = async (name) => {
        await page.waitForFunction(() => document.getAnimations().every((animation) =>
          animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity))
        await page.screenshot({ path: resolve(output, `${width}-${name}.png`) })
      }
      project = { ...project, name: 'Project', visibility: 'public' }
      await open('project')
      project = { ...project, visibility: 'protected' }
      await page.getByRole('button', { name: 'Simulate protected refresh' }).click()
      const name = page.getByRole('textbox', { name: /^Name/ })
      await name.fill('Renamed project'); await page.getByRole('button', { name: 'Save changes', exact: true }).click()
      await waitFor(() => state.writes.length === 1, 'project patch')
      assert.deepEqual(state.writes[0], { name: 'Renamed project' }); await shot('protected-project')
      column = { ...column, stateBindings: [] }
      await open('board')
      await page.getByRole('button', { name: 'Linear · A' }).click()
      await waitFor(() => state.held !== null, 'held binding save')
      await page.getByRole('button', { name: 'Linear · B' }).click(); release()
      await waitFor(() => state.writes.length === 2, 'combined bindings')
      assert.deepEqual(state.writes[1].stateBindings.map((row) => row.externalStateId), ['A', 'B'])
      await shot('board-bindings')
      await open('newsletter')
      // Use the fixture's actual campaign schema rather than fabricating a PATCH acknowledgement.
      state.campaign = await page.evaluate(async () => (await import('/e2e/newsletter/mock-data.ts')).campaigns()[0])
      const subject = page.getByRole('textbox', { name: 'Subject', exact: true }); const original = await subject.inputValue()
      await subject.fill('Earlier pending edit'); await subject.blur()
      await waitFor(() => state.held !== null, 'held newsletter save')
      await subject.fill(original); await subject.blur()
      assert.equal(state.writes.length, 1, 'campaign patches stay serialized while the earlier write is held')
      release()
      await waitFor(() => state.writes.length === 2, 'corrective original-value write')
      assert.deepEqual(state.writes, [{ subject: 'Earlier pending edit' }, { subject: original }])
      assert.equal(await subject.inputValue(), original); await shot('newsletter-undo')
      await open('rollback')
      for (const key of ['mail', 'sms', 'calls']) await page.getByRole('button', { name: key, exact: true }).click()
      await waitFor(() => state.held !== null, 'held patch failure'); release()
      await page.waitForFunction(() => [...document.querySelectorAll('[aria-pressed]')].every((node) => node.getAttribute('aria-pressed') === 'false'))
      assert.equal(state.writes.length, 1); await shot('rollback')
      assert.deepEqual(errors, [])
      console.log(`PASS ${width}: project visibility, board bindings, newsletter undo, patch rollback`)
    } catch (error) {
      const page = formContext.pages()[0]
      await page?.screenshot({ path: resolve(output, `${width}-forms-failure.png`) }).catch(() => {})
      await writeFile(resolve(output, `${width}-forms-failure.json`), JSON.stringify({
        error: String(error), errors, url: page?.url(), serverOutput: admin.output(),
        body: await page?.locator('body').innerText().catch(() => null),
      }, null, 2))
      throw error
    } finally { await formContext.close() }
    const context = await browser.newContext({ viewport: { width, height: 900 } }); const page = await context.newPage()
    const remote = []
    const apiReads = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('request', (request) => {
      const url = new URL(request.url())
      if (url.origin === new URL(ADMIN_URL).origin && url.pathname.startsWith('/api/')) apiReads.push(url.pathname)
    })
    await page.route('https://beacon.example/**', (route) => { remote.push(route.request().url()); return route.abort() })
    await page.route('https://human.example/**', (route) => route.fulfill({ contentType: 'image/svg+xml', body: SVG }))
    await page.route('**/approved-picture.svg', (route) => route.fulfill({ contentType: 'image/svg+xml', body: SVG }))
    await page.goto(`${ADMIN_URL}/e2e/audit-remediation/mutations.html?mode=markdown`)
    await page.locator('img[alt="attached"]').waitFor()
    await page.getByRole('img', { name: 'human', exact: true }).waitFor()
    await page.getByRole('img', { name: 'reviewed', exact: true }).waitFor()
    const confirmedHuman = page.getByRole('region', { name: 'Channel confirmed human', exact: true })
      .getByRole('img', { name: 'channel-confirmed-human within channel', exact: true })
    await confirmedHuman.waitFor()
    await waitFor(() => confirmedHuman.evaluate((image) => image.complete && image.naturalWidth > 0),
      'actual channel human preview loaded')
    for (const label of ['missing author', 'mismatched author', 'assistant', 'agent']) {
      const body = page.getByRole('region', { name: `Channel ${label}`, exact: true })
      await body.getByTestId('blocked-remote-image').waitFor()
      assert.equal(await body.getByRole('img').count(), 0, `${label} cannot render a remote image`)
    }
    await page.waitForTimeout(250); assert.deepEqual(remote, [])
    assert.deepEqual([...apiReads].sort(), [
      '/api/v1/tasks/projects', '/api/attachments/10000000-0000-4000-8000-000000000002',
    ].sort(), 'exactly the existing task-list projects read and authenticated image read; no other API reads')
    await page.screenshot({ path: resolve(output, `${width}-markdown-image-policy.png`), fullPage: true })
    await context.close()
    const cspContext = await browser.newContext({ viewport: { width, height: 900 } });
    const cspPage = await cspContext.newPage()
    cspPage.on('pageerror', (error) => errors.push(error.message))
    await cspPage.route('https://www.youtube-nocookie.com/**', (route) => route.fulfill({
      contentType: 'text/html', body: '<p>Authorized announcement video</p>',
    }))
    await cspPage.goto(`http://127.0.0.1:${API_PORT}/csp-proof`)
    await cspPage.frameLocator('[title="announcement"]').getByText('Authorized announcement video').waitFor()
    assert.ok(!state.objectReads.some((row) => row.path === '/evil'))
    await cspPage.screenshot({ path: resolve(output, `${width}-announcement-csp.png`) }); await cspContext.close()
    const announcementContext = await browser.newContext({ viewport: { width, height: 900 } });
    const announcementPage = await announcementContext.newPage()
    newsReads = 0
    let announcementErrors = 0
    announcementPage.on('pageerror', (error) => errors.push(error.message))
    announcementPage.on('console', (message) => {
      if (message.type() === 'error' && announcementErrors++ < 3) {
        console.error('Announcement browser error:', message.text().replace(/([?&]token=)[^\s'"]+/g, '$1[redacted]')
          .slice(0, 700))
      }
    })
    const policy = /set\s+\$csp\s+"([^"]+)"/.exec(
      await readFile(resolve(REPO_ROOT, 'infrastructure/docker/admin-nginx.conf'), 'utf8'))[1]
    let devPreamble = ''
    await announcementPage.route('**/__audit-dev-preamble.mjs', (route) =>
      route.fulfill({ contentType: 'text/javascript', body: devPreamble }))
    await announcementPage.route('**/e2e/audit-remediation/mutations.html?mode=announcement', async (route) => {
      const response = await route.fetch()
      // Vite injects its React-refresh preamble inline. Serve that development
      // preamble as a same-origin module, as production does with all scripts;
      // keep the shipped CSP exact, including its inline-script refusal.
      const body = (await response.text()).replace(/<script type="module">([\s\S]*?)<\/script>/, (_tag, source) => {
        devPreamble = source
        return '<script type="module" src="/__audit-dev-preamble.mjs"></script>'
      })
      const headers = { ...response.headers(), 'content-security-policy': policy }
      delete headers['content-length']; delete headers['content-encoding']
      console.log('Announcement document delivery:', response.status(), body.length, Boolean(devPreamble))
      await route.fulfill({ response, body, headers })
    })
    await announcementPage.route('**/approved-picture.svg', (route) => route.fulfill({ contentType: 'image/svg+xml', body: SVG }))
    await announcementPage.route('https://www.youtube-nocookie.com/**', (route) => route.fulfill({
      contentType: 'text/html', body: '<p>Authorized announcement video</p>',
    }))
    await announcementPage.goto(`${ADMIN_URL}/e2e/audit-remediation/mutations.html?mode=announcement`,
      { waitUntil: 'domcontentloaded', timeout: 15_000 })
    await announcementPage.getByRole('button', { name: 'Play Announcement video' }).click()
    await announcementPage.frameLocator('iframe').getByText('Authorized announcement video').waitFor()
    await announcementPage.waitForTimeout(250)
    assert.equal(newsReads, 1, 'one publication acknowledges once through stable mutation callbacks')
    await announcementPage.screenshot({ path: resolve(output, `${width}-announcement-playback.png`) })
    await announcementContext.close()
    assert.deepEqual(errors, [])
    console.log(`PASS ${width}: image policy and announcement CSP`)
  }
  console.log(`Six scoped Admin mutation/image/CSP regressions passed. Evidence: ${output}`)
} catch (error) {
  if (browser) for (const context of browser.contexts()) for (const page of context.pages()) {
    console.error('Browser regression failure:', page.url(),
      (await page.locator('body').innerText({ timeout: 1000 }).catch(() => 'No body was loaded')).slice(0, 3000))
    await page.screenshot({ path: resolve(output, 'failure.png'), timeout: 3000 }).catch(() => {})
  }
  throw error
} finally {
  release()
  try { await browser?.close() }
  finally {
    try { if (admin) await stopProcess(admin) }
    finally {
      await new Promise((done) => server.close(done))
      await new Promise((done) => objectServer.close(done))
    }
  }
}
