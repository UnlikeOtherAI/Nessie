import { verifyDocumentSaveOwnership, verifyExistingDocumentSaveOwnership } from './document-save-ownership.mjs'
import { createCreationTransport } from './creation-transport.mjs'
import { verifyCreationRecovery } from './creation-recovery.mjs'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, API_PORT, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

// A real HTTP fixture (no Playwright network routing during cache tests), so
// Chromium's persistent HTTP cache and cross-origin redirects are exercised.
const ID = '10000000-0000-4000-8000-000000000001'
const now = '2026-10-14T12:00:00.000Z'
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="teal"/></svg>'
const output = resolve(process.env.ADMIN_AUDIT_EVIDENCE_DIR ?? resolve(homedir(), '.nessie/testing/admin-audit-20261014'))
const state = { role: 'owner', writes: [], attachmentReads: [], objectReads: [], redirect: false,
  entitlementProbe: false, holdDocument: false, held: null }
let signInState = '', signInCount = 0, connectionReads = 0, connected = false, signInProvider = 'linear'
let reauthorizeId = null
let newsReads = 0
const trelloSubmissions = [], claimedStates = new Set()
let project = { id: ID, organizationId: ID, name: 'Project', description: null, visibility: 'public',
  avatarAttachmentId: null, avatarEmoji: null, memberCount: 1, createdAt: now }
let column = { id: ID, name: 'Todo', category: 'todo', position: 0, stateBindings: [], iconEmoji: null }
const version = { id: ID, pageId: ID, versionNumber: 1, body: '<p>Existing document words.</p>', bodyRef: null,
  attachmentId: null, sourceContentHash: null, authorType: 'user', authorId: ID, changeComment: null,
  createdAt: now, sourceRef: '', visibilityReason: '', policyChainTrace: [] }
let document = { id: ID, spaceId: ID, title: 'Standalone plan', summary: null, kind: 'document', metadata: null,
  parentPageId: null, position: 0, status: 'published', labels: [], latestVersion: version,
  publishedVersion: version, publishedVersionId: ID, sourceRef: '', visibilityReason: '', policyChainTrace: [],
  createdAt: now, updatedAt: now }
const space = { id: ID, name: 'Documents', canWrite: true, canManageAccess: true, projectId: ID,
  organizationId: ID, visibility: 'public', sensitivityTier: 'internal', metadata: null, memberAgentIds: [],
  memberUserIds: [], createdAt: now, updatedAt: now }
const me = () => ({ auth: { providerId: 'local', providerType: 'local' },
  context: { bootstrapMode: false, organizationId: ID, projectId: ID, teamId: ID },
  user: { id: ID, displayName: 'Reader', email: 'reader@example.test', roleIds: [state.role], superAdmin: false,
    preferences: {}, createdAt: now }, memberships: [],
  session: { issuedAt: now, expiresAt: '2050-01-01T00:00:00.000Z', sessionId: ID } })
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
const creation = createCreationTransport({ space, version, now, json, readBody })
const objectServer = createServer((request, response) => {
  state.objectReads.push({ path: request.url, authorization: request.headers.authorization })
  response.writeHead(200, { 'content-type': 'image/svg+xml', 'access-control-allow-origin': '*' }); response.end(SVG)
})
await new Promise((done) => objectServer.listen(0, '127.0.0.1', done))
const signedOrigin = `http://127.0.0.1:${objectServer.address().port}`
await assertFreshServersAvailable()
const server = createServer(async (request, response) => {
  const path = new URL(request.url, 'http://fixture').pathname
  if (await creation.handle(request, response, path)) return
  if (path === '/oauth-popup') {
    response.writeHead(200, { 'content-type': 'text/html' }); return response.end('<p>Provider fixture</p>')
  }
  if (path === '/api/board-sources/providers') return json(response,
    ['linear', 'trello'].map((provider) => ({ provider, methods: ['oauth'] })))
  if (path.startsWith('/api/board-sources/connections/') && path.endsWith('/start')) {
    reauthorizeId = (await readBody(request)).reauthorizeConnectionId ?? null
    signInProvider = path.includes('/trello/') ? 'trello' : 'linear'
    signInState = `opaque-attempt-${++signInCount}`
    return json(response, { authorizeUrl: `http://127.0.0.1:${API_PORT}/oauth-popup`,
      callbackOrigin: `http://127.0.0.1:${API_PORT}`, state: signInState })
  }
  if (path === '/api/board-sources/connections/trello/complete') {
    const body = await readBody(request)
    const authenticated = request.headers.authorization === 'Bearer audit-fixture'
    trelloSubmissions.push({ state: body.state, authenticated })
    if (!authenticated || body.state !== signInState || claimedStates.has(body.state)) return json(response, null, 403)
    claimedStates.add(body.state)
    if (body.token !== 'synthetic-token') return json(response, null, 502)
    connected = true
    return json(response, { connectionId: ID })
  }
  if (path === '/api/board-sources/connections') {
    connectionReads += 1
    return json(response, connected ? [{ id: ID, provider: signInProvider, status: 'active', isOwnedByViewer: true,
      externalAccountId: 'reader@example.test', authMethod: 'oauth' }] : [])
  }
  if (path.endsWith('/containers')) return json(response, [])
  if (path === '/api/health') return json(response, { ok: true })
  if (path === '/api/auth/me') return json(response, me())
  if (path === '/api/auth/accounts') return json(response, { accounts: [] })
  if (path === '/api/news') return json(response, { notificationsMuted: false, unreadCount: 1, articles: [{
    id: ID, title: 'Announcement video', body: 'An intended video embed', imageUrl: '/approved-picture.svg',
    youtubeUrl: 'https://www.youtube.com/watch?v=fixture', youtubeId: 'fixture', publicationVersion: 1,
    publishedAt: now, createdAt: now, updatedAt: now,
  }] })
  if (path === '/api/news/read') { newsReads += 1; return json(response, { ok: true }) }
  if (path === '/api/projects' && request.method === 'GET') return json(response,
    state.role === 'owner' ? [{ ...project, name: state.entitlementProbe ? 'Previously entitled project' : project.name }] : [])
  if (path === `/api/projects/${ID}` && request.method === 'PATCH') {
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
    state.attachmentReads.push(request.headers.authorization)
    if (request.headers.authorization === 'Bearer second-person') return json(response, null, 403)
    if (state.redirect) {
      response.writeHead(302, { location: `${signedOrigin}/signed`, 'cache-control': 'private, max-age=31536000, immutable' })
      return response.end()
    }
    response.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'private, max-age=31536000, immutable' })
    return response.end(SVG)
  }
  if (path === `/api/knowledge-base/spaces/${ID}`) return json(response, space)
  if (path === `/api/knowledge-base/spaces/${ID}/pages`) return json(response, [document])
  if (path === `/api/knowledge-base/pages/${ID}/versions`) return json(response, [version])
  if (path === `/api/knowledge-base/pages/${ID}`) {
    if (request.method === 'PATCH') {
      const patch = await readBody(request); state.writes.push(patch)
      if (state.holdDocument) {
        state.holdDocument = false
        await new Promise((done) => { state.held = done })
      }
      document = { ...document, ...patch }
    }
    return json(response, document)
  }
  if (path === '/csp-proof') {
    const config = await readFile(resolve(REPO_ROOT, 'infrastructure/docker/admin-nginx.conf'), 'utf8')
    const csp = /set\s+\$csp\s+"([^"]+)"/.exec(config)[1]
    response.writeHead(200, { 'content-type': 'text/html', 'content-security-policy': csp })
    return response.end(`<iframe title="announcement" src="https://www.youtube-nocookie.com/embed/fixture"></iframe>
      <iframe title="untrusted" src="${signedOrigin}/evil"></iframe>`)
  }
  return json(response, [])
})
await new Promise((done) => server.listen(API_PORT, '127.0.0.1', done))
let admin, browser
try {
  admin = await startAdmin({ reuseExisting: false })
  browser = await launchBrowser(); await mkdir(output, { recursive: true })
  assert.ok((await fetch(ADMIN_URL).then((response) => response.text())).includes('@vite/client'))
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } })
    await context.addInitScript(() => localStorage.setItem('nessie.admin.token', 'audit-fixture'))
    const page = await context.newPage(); const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    const open = async (mode) => {
      release(); state.writes = []
      await page.goto(`${ADMIN_URL}/e2e/audit-remediation/index.html?mode=${mode}`, { waitUntil: 'domcontentloaded' })
    }
    const shot = async (name) => {
      await page.waitForFunction(() => document.getAnimations().every((animation) =>
        animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity))
      await page.screenshot({ path: resolve(output, `${width}-${name}.png`) })
    }
    if (process.env.ADMIN_AUDIT_CREATION_ONLY === '1') {
      await verifyCreationRecovery({ page, open, shot, waitFor, creation })
      assert.deepEqual(errors, [])
      await context.close()
      continue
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
    await open('drafts')
    const title = page.getByRole('textbox', { name: 'Document title', exact: true })
    await title.fill('Space A unsent'); await page.waitForTimeout(350)
    await page.getByRole('button', { name: 'space-B', exact: true }).click()
    await waitFor(async () => (await title.inputValue()) === '', 'empty destination B draft')
    await title.fill('Space B unsent'); await page.waitForTimeout(350)
    await page.getByRole('button', { name: 'folder-C', exact: true }).click()
    await waitFor(async () => (await title.inputValue()) === '', 'empty destination folder draft')
    await page.getByRole('button', { name: 'space-A', exact: true }).click()
    await waitFor(async () => (await title.inputValue()) === 'Space A unsent', 'restored destination draft')
    assert.equal(await title.inputValue(), 'Space A unsent'); await shot('destination-drafts')
    await verifyDocumentSaveOwnership({ page, open, shot, waitFor })
    await open('rollback')
    for (const key of ['mail', 'sms', 'calls']) await page.getByRole('button', { name: key, exact: true }).click()
    await waitFor(() => state.held !== null, 'held patch failure'); release()
    await page.waitForFunction(() => [...document.querySelectorAll('[aria-pressed]')].every((node) => node.getAttribute('aria-pressed') === 'false'))
    assert.equal(state.writes.length, 1); await shot('rollback')
    await open('document'); await page.getByText('Existing document words.', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Edit document', exact: true }).click()
    await page.getByRole('textbox', { name: 'Document title', exact: true }).fill('Renamed standalone plan')
    await page.getByRole('button', { name: 'Save version', exact: true }).click()
    await verifyExistingDocumentSaveOwnership({ page, release, shot,
      hold: () => { state.holdDocument = true },
      waitFor: { ready: waitFor, held: () => waitFor(() => state.held !== null, 'held document save') },
    })
    if (width === 390) {
      await page.getByRole('toolbar').getByRole('button', { name: 'More page actions', exact: true }).click()
      await page.getByRole('menuitem', { name: 'History', exact: true }).click()
    } else await page.getByRole('button', { name: 'Version history', exact: true }).click()
    await page.getByRole('dialog').waitFor()
    await page.waitForFunction(() => document.getAnimations().every((animation) =>
      animation.playState !== 'running' && animation.playState !== 'pending'))
    const closeHistory = page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true })
    assert.equal(await closeHistory.evaluate((element) => {
      const rect = element.getBoundingClientRect()
      return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)?.closest('button') === element
    }), true, 'the settled dialog controls are above every backdrop')
    await shot('standalone-history')
    assert.equal(state.writes[0].title, 'Renamed standalone plan')
    assert.ok(state.writes[0].body.includes('Existing document words.'))
    assert.deepEqual(errors, []); console.log(`Admin form/document regressions passed at ${width}px`)
    await context.close()
  }
  if (process.env.ADMIN_AUDIT_CREATION_ONLY !== '1') {
  const context = await browser.newContext(); const page = await context.newPage()
  const remote = []
  await page.route('https://beacon.example/**', (route) => { remote.push(route.request().url()); return route.abort() })
  await page.route('https://human.example/**', (route) => route.fulfill({ contentType: 'image/svg+xml', body: SVG }))
  await page.route('**/approved-picture.svg', (route) => route.fulfill({ contentType: 'image/svg+xml', body: SVG }))
  await page.goto(`${ADMIN_URL}/e2e/audit-remediation/index.html?mode=markdown`)
  await page.locator('img[alt="attached"]').waitFor()
  await page.getByRole('img', { name: 'human' }).waitFor(); await page.getByRole('img', { name: 'reviewed' }).waitFor()
  await page.waitForTimeout(250); assert.deepEqual(remote, [])
  await page.screenshot({ path: resolve(output, 'markdown-image-policy.png') }); await context.close()
  const oauthContext = await browser.newContext(); const oauthPage = await oauthContext.newPage()
  await oauthPage.goto(`${ADMIN_URL}/e2e/audit-remediation/index.html?mode=oauth`)
  const [popup] = await Promise.all([
    oauthPage.waitForEvent('popup'), oauthPage.getByRole('button', { name: 'Sign in to Linear…' }).click(),
  ])
  await popup.waitForLoadState('domcontentloaded')
  const before = connectionReads
  const completePopup = (ok, attempt) => popup.evaluate(({ ok, attempt, target }) => window.opener.postMessage(
    { source: 'nessie-board-source', ok, state: attempt }, target,
  ), { ok, attempt, target: new URL(ADMIN_URL).origin })
  await completePopup(true, 'older-state'); await oauthPage.waitForTimeout(150)
  assert.equal(connectionReads, before, 'the correct popup with an old state cannot complete this attempt')
  connected = true; await completePopup(true, signInState)
  await waitFor(() => connectionReads === before + 1, 'authorized OAuth completion refetch')
  await oauthPage.getByRole('option', { name: 'Linear · reader@example.test' }).waitFor({ state: 'attached' })
  await oauthPage.screenshot({ path: resolve(output, 'cross-origin-oauth-completion.png') })
  await popup.close()
  for (const ok of [true, false]) {
    const [trelloPopup] = await Promise.all([
      oauthPage.waitForEvent('popup'), oauthPage.getByRole('button', { name: 'Sign in to Trello…' }).click(),
    ])
    await trelloPopup.waitForLoadState('domcontentloaded')
    await trelloPopup.evaluate(() => {
      window.__acks = []
      window.addEventListener('message', (event) => {
        if (event.data?.phase === 'trello-result') window.__acks.push(event.data)
      })
    })
    const beforeSubmit = trelloSubmissions.length
    const send = () => trelloPopup.evaluate(({ attempt, target, token }) => window.opener.postMessage({
      source: 'nessie-board-source', phase: 'trello-token', state: attempt, token,
    }, target), { attempt: signInState, target: new URL(ADMIN_URL).origin,
      token: ok ? 'synthetic-token' : 'synthetic-denied-token' })
    await send(); await send()
    await trelloPopup.waitForFunction(() => window.__acks.length === 1)
    assert.deepEqual(await trelloPopup.evaluate(() => window.__acks), [{
      source: 'nessie-board-source', phase: 'trello-result', state: signInState, ok,
    }])
    assert.equal(trelloSubmissions.length, beforeSubmit + 1, 'replayed token handoffs cannot submit twice')
    assert.equal(trelloSubmissions.at(-1).authenticated, true, 'only the bearer-bearing opener completes the token')
    if (ok) await oauthPage.getByRole('option', { name: 'Trello · reader@example.test' }).waitFor({ state: 'attached' })
    else await oauthPage.getByText('The account could not be connected. Try signing in again.', { exact: true }).waitFor()
    await oauthPage.screenshot({ path: resolve(output, `trello-${ok ? 'connected' : 'denied'}.png`) })
    await trelloPopup.close()
  }
  await oauthContext.close()
  for (const [mode, label] of [['integration', 'Connect Linear'], ['accounts', 'Connect Linear'], ['reconnect', 'Reconnect']]) {
    const doorwayContext = await browser.newContext(); const doorway = await doorwayContext.newPage()
    await doorway.goto(`${ADMIN_URL}/e2e/audit-remediation/index.html?mode=${mode}`)
    const [doorwayPopup] = await Promise.all([
      doorway.waitForEvent('popup'), doorway.getByRole('button', { name: label, exact: true }).click(),
    ])
    await doorwayPopup.waitForLoadState('domcontentloaded')
    if (mode === 'reconnect') assert.equal(reauthorizeId, ID, 'reconnect preserves the original account target')
    const beforeDoorway = connectionReads
    await doorwayPopup.evaluate(({ state, target }) => window.opener.postMessage({
      source: 'nessie-board-source', state, ok: true,
    }, target), { state: signInState, target: new URL(ADMIN_URL).origin })
    // Integration's no-list surface still invalidates the existing account read;
    // the reconnect surface owns a mounted connection query that must re-read.
    if (mode === 'reconnect') await waitFor(() => connectionReads > beforeDoorway, 'reconnect authorized refetch')
    await doorway.screenshot({ path: resolve(output, `board-sign-in-${mode}.png`) })
    await doorwayPopup.close(); await doorwayContext.close()
  }
  // A separate unrouted context leaves Chromium's HTTP cache enabled.
  const cacheContext = await browser.newContext(); const cachePage = await cacheContext.newPage()
  state.attachmentReads = []
  await cachePage.goto(`${ADMIN_URL}/e2e/audit-remediation/index.html?mode=prime`)
  const legacyRead = async (token) => cachePage.evaluate(async (token) => {
    const response = await fetch('/api/attachments/10000000-0000-4000-8000-000000000002', {
      headers: { authorization: `Bearer ${token}` }, cache: 'force-cache',
    })
    await response.arrayBuffer(); return response.ok
  }, token)
  assert.equal(await legacyRead('first-person'), true)
  assert.equal(await legacyRead('first-person'), true)
  assert.equal(state.attachmentReads.length, 1, 'an immutable response is genuinely fresh in the HTTP cache')
  const oldReads = state.attachmentReads.length
  const legacyCrossAccount = await legacyRead('second-person')
  console.log(`Synthetic legacy HTTP cache cross-account reuse: ${legacyCrossAccount && state.attachmentReads.length === oldReads}`)
  state.attachmentReads = []
  await cachePage.goto(`${ADMIN_URL}/e2e/audit-remediation/index.html?mode=attachment`)
  await cachePage.getByRole('img', { name: 'private attachment' }).waitFor()
  await cachePage.getByRole('button', { name: 'Switch reader' }).click()
  await cachePage.getByRole('button', { name: 'Read again' }).click()
  await waitFor(() => state.attachmentReads.length === 2, 'network reauthorization despite immutable HTTP cache')
  assert.deepEqual(state.attachmentReads, ['Bearer first-person', 'Bearer second-person'])
  assert.equal(await cachePage.getByRole('img').count(), 0)
  await cachePage.screenshot({ path: resolve(output, 'attachment-account-switch.png') })
  state.redirect = true; state.objectReads = []
  await cachePage.reload(); await cachePage.getByRole('img', { name: 'private attachment' }).waitFor()
  assert.equal(state.objectReads.length, 1); assert.equal(state.objectReads[0].authorization, undefined)
  await cacheContext.close()
  const permissionContext = await browser.newContext(); const permissionPage = await permissionContext.newPage()
  await permissionContext.addInitScript(() => localStorage.setItem('nessie.admin.token', 'audit-fixture'))
  state.role = 'owner'
  state.entitlementProbe = true
  await permissionPage.goto(`${ADMIN_URL}/e2e/audit-remediation/index.html?mode=entitlements`)
  await permissionPage.getByText('Previously entitled project', { exact: true }).waitFor()
  const oldGeneration = await permissionPage.evaluate(async () =>
    (await import('/src/lib/team-content-context.ts')).readTeamContentContext().generation)
  state.role = 'member'; await permissionPage.getByRole('button', { name: 'Refresh permissions' }).click()
  await permissionPage.getByText('member', { exact: true }).waitFor()
  assert.equal(await permissionPage.getByText('Previously entitled project', { exact: true }).count(), 0)
  const generation = await permissionPage.evaluate(async () =>
    (await import('/src/lib/team-content-context.ts')).readTeamContentContext().generation)
  assert.notEqual(generation, oldGeneration)
  await permissionPage.waitForTimeout(1100)
  assert.equal(await permissionPage.evaluate(() => Object.keys(localStorage)
    .filter((key) => key.includes('read-cache')).some((key) => localStorage.getItem(key)
      .includes('Previously entitled project'))), false)
  await permissionPage.screenshot({ path: resolve(output, 'live-entitlement-reset.png') })
  await permissionContext.close()
  const cspContext = await browser.newContext(); const cspPage = await cspContext.newPage()
  await cspPage.route('https://www.youtube-nocookie.com/**', (route) => route.fulfill({
    contentType: 'text/html', body: '<p>Authorized announcement video</p>',
  }))
  await cspPage.goto(`http://127.0.0.1:${API_PORT}/csp-proof`)
  await cspPage.frameLocator('[title="announcement"]').getByText('Authorized announcement video').waitFor()
  assert.ok(!state.objectReads.some((row) => row.path === '/evil'))
  await cspPage.screenshot({ path: resolve(output, 'announcement-csp.png') }); await cspContext.close()
  const announcementContext = await browser.newContext(); const announcementPage = await announcementContext.newPage()
  newsReads = 0
  let announcementErrors = 0
  announcementPage.on('pageerror', (error) => console.error('Announcement render error:', error.message))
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
  await announcementPage.route('**/e2e/audit-remediation/index.html?mode=announcement', async (route) => {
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
  await announcementPage.goto(`${ADMIN_URL}/e2e/audit-remediation/index.html?mode=announcement`,
    { waitUntil: 'domcontentloaded', timeout: 15_000 })
  await announcementPage.getByRole('button', { name: 'Play Announcement video' }).click()
  await announcementPage.frameLocator('iframe').getByText('Authorized announcement video').waitFor()
  await announcementPage.waitForTimeout(250)
  assert.equal(newsReads, 1, 'one publication acknowledges once through stable mutation callbacks')
  await announcementPage.screenshot({ path: resolve(output, 'announcement-playback.png') })
  await announcementContext.close()
  }
  console.log(`Admin browser regressions passed. Evidence: ${output}`)
} catch (error) {
  if (browser) for (const context of browser.contexts()) for (const page of context.pages()) {
    console.error('Browser regression failure:', page.url(),
      (await page.locator('body').innerText({ timeout: 1000 }).catch(() => 'No body was loaded')).slice(0, 3000))
    if (await page.locator('body').count()) await page.screenshot({ path: resolve(output, 'failure.png'),
      timeout: 3000 }).catch(() => {})
  }
  throw error
} finally {
  release(); await browser?.close(); if (admin) await stopProcess(admin)
  await new Promise((done) => server.close(done)); await new Promise((done) => objectServer.close(done))
}
