import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, API_PORT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createCreationTransport, CREATION_SPACE } from './creation-transport.mjs'
import { verifyCreationRecovery } from './creation-recovery.mjs'
import { verifyDocumentSaveOwnership, verifyExistingDocumentSaveOwnership } from './document-save-ownership.mjs'

const ID = '10000000-0000-4000-8000-000000000001'
const EXISTING = '73000000-0000-4000-8000-000000000050'
const cases = (process.env.DOCUMENTS_RECOVERY_CASES ?? '1280:all,390:all').split(',').map((entry) => {
  const [width, phase] = entry.split(':')
  assert(['1280', '390'].includes(width) && ['all', 'standalone'].includes(phase), 'Unknown Documents case')
  return { width: Number(width), phase }
})
const now = '2026-10-15T12:00:00Z'
const version = { id: '73000000-0000-4000-8000-000000000060', pageId: EXISTING, versionNumber: 1,
  body: 'Existing document words.', bodyRef: null, attachmentId: null, sourceContentHash: null,
  authorType: 'user', authorId: ID, changeComment: null, createdAt: now, sourceRef: '',
  visibilityReason: '', policyChainTrace: [] }
const space = { id: CREATION_SPACE, name: 'Recovery documents', canWrite: true, canManageAccess: true,
  projectId: ID, organizationId: ID, visibility: 'project', sensitivityTier: 'normal', ownerAgentId: null,
  ownerUserId: null, metadata: null, memberAgentIds: [], memberUserIds: [], createdAt: now, updatedAt: now }
const json = (response, data) => { response.writeHead(200, { 'content-type': 'application/json' })
  response.end(JSON.stringify({ data })) }
const readBody = async (request) => {
  const chunks = []; for await (const chunk of request) chunks.push(chunk)
  return JSON.parse(Buffer.concat(chunks).toString() || '{}')
}
const waitFor = async (condition, label) => {
  const deadline = Date.now() + 20_000
  while (!await condition()) {
    assert(Date.now() < deadline, label)
    await new Promise((done) => setTimeout(done, 25))
  }
}
const root = resolve(homedir(), '.nessie/testing/documents-recovery-delivery')
await mkdir(root, { recursive: true })
const output = await mkdtemp(resolve(root, 'run-'))
console.log(`Evidence: ${output}`)
const creation = createCreationTransport({ space, version, now, json, readBody })
creation.pages.set(EXISTING, { ...space, id: EXISTING, spaceId: CREATION_SPACE, title: 'Standalone plan',
  kind: 'document', revision: 0, labels: [], summary: null, metadata: null, parentPageId: null, position: 0,
  latestVersion: version, publishedVersion: version, publishedVersionId: version.id, status: 'published',
  sourceRef: '', visibilityReason: '', policyChainTrace: [] })
const unexpected = [], serverErrors = [], results = [], attachmentReads = [], patches = []
const pageReads = { count: 0, refused: false }
let holdDocument = false, held = null, admin, browser
const api = createServer((request, response) => { void (async () => {
  const path = new URL(request.url, 'http://fixture').pathname
  if (request.method === 'GET' && path === `/api/v1/knowledge/pages/${EXISTING}`) {
    pageReads.count++
    if (pageReads.refused) {
      response.writeHead(503, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ error: { code: 'FAILED', message: 'Page unavailable' } }))
      return
    }
  }
  if (request.method === 'PATCH' && path === `/api/v1/knowledge/pages/${EXISTING}`) {
    const body = await readBody(request)
    const ifMatch = request.headers['if-match']
    patches.push({ body, ifMatch })
    if (holdDocument) await new Promise((done) => { held = done })
    const page = creation.pages.get(EXISTING)
    if (ifMatch !== undefined && Number(String(ifMatch).replaceAll('"', '')) !== page.revision) {
      response.writeHead(409, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ error: { code: 'KNOWLEDGE_PAGE_REVISION_CONFLICT',
        message: 'This page changed since you started editing', details: { currentRevision: page.revision } } }))
      return
    }
    page.title = body.title; page.revision++
    page.latestVersion = { ...page.latestVersion, body: body.body, versionNumber: page.latestVersion.versionNumber + 1 }
    json(response, page); return
  }
  if (await creation.handle(request, response, path)) return
  if (path === '/api/v1/knowledge/spaces') { json(response, [space]); return }
  // The sharing doorway names the page's project.
  if (request.method === 'GET' && path === '/api/v1/tasks/projects') { json(response, [{ id: ID, name: 'Research',
    avatarEmoji: null, avatarAttachmentId: null, organizationId: ID, memberCount: 1, createdAt: now }]); return }
  if (request.method === 'GET' && (path === '/api/v1/identity/users' || path === '/api/v1/agents')) {
    json(response, []); return
  }
  if (path === '/api/auth/me') { json(response, { user: { id: ID, roleIds: ['owner'], superAdmin: false,
    preferences: {} }, context: { organizationId: ID, projectId: ID, teamId: ID } }); return }
  const versions = path.match(/^\/api\/v1\/knowledge\/pages\/([^/]+)\/versions$/)
  if (versions && creation.pages.has(versions[1])) {
    json(response, [creation.pages.get(versions[1]).latestVersion]); return
  }
  const emptyPageRead = path.match(
    /^\/api\/v1\/knowledge\/pages\/([^/]+)\/(comments|notes|annotations|attachments|backlinks)$/,
  )
  if (request.method === 'GET' && emptyPageRead && creation.pages.has(emptyPageRead[1])) {
    if (emptyPageRead[2] === 'attachments') attachmentReads.push(emptyPageRead[1])
    json(response, []); return
  }
  unexpected.push({ path, method: request.method })
  response.writeHead(404, { 'content-type': 'application/json' }); response.end(JSON.stringify({ error: {
    code: 'NOT_FOUND', message: 'Unexpected fixture request' } }))
})().catch((error) => { serverErrors.push(error.stack); response.destroy(error) }) })
try {
  await new Promise((done, fail) => { api.once('error', fail); api.listen(API_PORT, '127.0.0.1', done) })
  admin = await startAdmin({ reuseExisting: false })
  const health = await fetch(ADMIN_URL), html = await health.text()
  assert.equal(health.status, 200); assert(html.includes('@vite/client'))
  await writeFile(resolve(output, 'health.json'), JSON.stringify({ status: health.status, viteClient: true }))
  browser = await launchBrowser()
  for (const { width, phase } of cases) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce', locale: 'en-GB' })
    const page = await context.newPage(), errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    const shot = (name) => page.screenshot({ path: resolve(output, `${width}-${name}.png`), fullPage: true })
    const open = (mode) => page.goto(`${ADMIN_URL}/e2e/audit-remediation/index.html?mode=${mode}`,
      { waitUntil: 'domcontentloaded', timeout: 180_000 })
    patches.length = 0
    let publicationProof
    try {
      if (phase === 'all') {
      await verifyDocumentSaveOwnership({ page, open, shot, waitFor })
      await verifyCreationRecovery({ page, open, shot, waitFor, creation })
      // A real saved-page menu must keep main's exact-version publication and body-sharing doorway.
      await open('creation-recovery')
      await page.getByRole('button', { name: 'New recovery document', exact: true }).click()
      await page.getByRole('textbox', { name: 'Document title', exact: true }).fill('Publication and sharing')
      await page.locator('[contenteditable=true]').fill('Only these published words')
      await page.getByRole('button', { name: 'Save as draft', exact: true }).click()
      const saved = page.getByRole('status', { name: 'Saved document' })
      await waitFor(async () => Boolean(await saved.innerText()), 'draft saved')
      const pageId = await saved.innerText(), record = creation.pages.get(pageId)
      const originalActor = record.latestVersion.authorId, expectedVersionId = record.latestVersion.id
      const publish = page.getByRole('button', { name: 'Publish', exact: true }).filter({ visible: true })
      if (await publish.count()) await publish.first().click()
      else {
        await page.getByRole('button', { name: 'More page actions', exact: true })
          .filter({ visible: true }).click()
        await page.getByRole('menu').getByText('Publish', { exact: true }).click()
      }
      await waitFor(() => record.publishedVersionId === expectedVersionId, 'menu publishes reviewed version')
      const published = creation.state.requests.findLast((item) =>
        item.pageId === pageId && item.body?.expectedVersionId)
      assert.deepEqual(published.body, { expectedVersionId })
      assert.equal(record.latestVersion.authorId, originalActor)
      await page.getByRole('button', { name: 'Let Research read this', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: /^Let everyone in Research read version \d+\?$/ })
      await dialog.getByText('Only these published words', { exact: true }).waitFor()
      await shot('published-body-review')
      await dialog.getByRole('button', { name: 'Share', exact: true }).click()
      await dialog.getByText('Everyone in Research can read this version.', { exact: true }).waitFor()
      assert.equal(creation.state.grants.at(-1).versionId, expectedVersionId)
      await shot('published-body-shared')
      publicationProof = { expectedVersionId, originalActor }
      }
      const attachmentsResponse = page.waitForResponse((response) => response.request().method() === 'GET'
        && new URL(response.url()).pathname === `/api/v1/knowledge/pages/${EXISTING}/attachments`)
      await open('document')
      const response = await attachmentsResponse
      assert.equal(response.status(), 200)
      assert.deepEqual(await response.json(), { data: [] })
      await page.getByText('No comments yet.', { exact: true }).waitFor()
      assert(attachmentReads.includes(EXISTING), 'The actual standalone attachment panel read its own page')
      // Inline empty lists are intentionally hidden; only the sheet variant shows empty copy.
      assert.equal(await page.getByText('Attachments (0)', { exact: true }).count(), 0)
      assert.equal(await page.getByText('Couldn’t load attachments.', { exact: true }).count(), 0)
      assert.equal(await page.getByRole('button', { name: 'Add attachment', exact: true }).isEnabled(), true)
      await shot('standalone-attachments-empty')
      await verifyExistingDocumentSaveOwnership({ page, pageReads, shot, patches: () => patches,
        bumpRevision: (title) => {
          const record = creation.pages.get(EXISTING); record.title = title; record.revision++
        },
        hold: () => { holdDocument = true; held = null },
        release: () => { holdDocument = false; held?.(); held = null },
        waitFor: { held: () => waitFor(() => Boolean(held), 'existing save held'), ready: waitFor } })
      const historyAction = page.getByRole('button', { name: 'Version history', exact: true })
        .filter({ visible: true })
      if (await historyAction.count()) await historyAction.click()
      else {
        await page.getByRole('button', { name: 'More page actions', exact: true })
          .filter({ visible: true }).click()
        await page.getByRole('menu', { name: 'More page actions', exact: true })
          .getByRole('menuitem', { name: 'History', exact: true }).click()
      }
      const history = page.getByRole('dialog', { name: 'Version history', exact: true })
      await history.waitFor()
      const historyVersion = creation.pages.get(EXISTING).latestVersion
      const currentVersion = history.getByRole('radiogroup', { name: 'Versions', exact: true })
        .getByRole('radio', { name: `v${historyVersion.versionNumber}`, exact: true })
      await currentVersion.waitFor()
      assert.equal(await currentVersion.getAttribute('aria-checked'), 'true')
      const versionContent = history.locator('.min-h-28')
      await waitFor(async () => {
        const bodies = await versionContent.allTextContents()
        return bodies.length === 2 && bodies.every((body) => body.trim() === 'Existing document words.')
      }, 'History renders the selected and current version bodies')
      assert.deepEqual((await versionContent.allTextContents()).map((body) => body.trim()),
        ['Existing document words.', 'Existing document words.'])
      await shot('standalone-history')
      await history.getByRole('button', { name: 'Close', exact: true }).first().click()
      assert.deepEqual(errors, []); assert.deepEqual(serverErrors, []); assert.deepEqual(unexpected, [])
      results.push({ width, phase, ...publicationProof, historyVersionNumber: historyVersion.versionNumber,
        counts: { ...creation.state.counts }, attachmentReads,
        grants: structuredClone(creation.state.grants), requests: creation.state.requests.map((request) => ({
          ...request, ...(request.headers ? { headers: {
            'if-match': request.headers['if-match'], 'idempotency-key': request.headers['idempotency-key'],
          } } : {}),
        })) })
      console.log(`PASS ${width} ${phase} documents recovery/publication/sharing/standalone`)
    } catch (error) {
      await shot('failure').catch(() => {})
      await writeFile(resolve(output, `${width}-${phase}-failure.json`), JSON.stringify({
        message: error.message, errors, serverErrors, unexpected, patches,
        counts: creation.state.counts, results, attachmentReads,
      }, null, 2))
      throw error
    }
    finally { holdDocument = false; held?.(); held = null; await context.close() }
  }
  await writeFile(resolve(output, 'results.json'), JSON.stringify(results, null, 2))
} finally {
  try { await browser?.close() } finally {
    try { await stopProcess(admin) } finally {
      api.closeAllConnections(); await new Promise((done) => api.close(done))
    }
  }
}
