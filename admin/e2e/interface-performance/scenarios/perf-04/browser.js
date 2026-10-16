import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { PrismaClient } from '@prisma/client'
import { issueSessionToken } from '../../../../../api/src/auth/session.ts'
import { launchBrowser, openViewportContext } from '../../../navigation/lib/browser.mjs'
import { ADMIN_URL, API_URL } from '../../../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, startApi, stopProcess } from '../../../navigation/lib/servers.mjs'
import { RequestLedger } from '../../harness/request-ledger.mjs'
import { seedDocumentsBrowser } from './browser-fixture.js'

const repoRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const git = args => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8', windowsHide: true }).trim()

/** Real API/reader/Finder/dashboard journey; no HTTP interception or bearer files. */
export const runDocumentsBrowser = async ({ evidence, manualReview = false }) => {
  assert.ok(!process.env.CI)
  assert.equal(new URL(process.env.DATABASE_URL).pathname.slice(1), 'nessie_interface_perf_20261016_04')
  assert.equal(process.env.NESSIE_API_PORT, '6014')
  assert.equal(process.env.NESSIE_ADMIN_PORT, '6015')
  assert.ok(evidence && isAbsolute(evidence) && relative(repoRoot, evidence).startsWith('..')
    && !evidence.replaceAll('\\', '/').includes('/.worktrees/'))
  process.env.NAV_E2E_ADMIN_MODE = 'dev'
  process.env.NAV_E2E_HEADED = '0'
  process.env.NESSIE_AUTH_SECRET ??= 'perf04-synthetic-local-session-authority'
  const prisma = new PrismaClient()
  const report = { revision: git(['rev-parse', 'HEAD']), tree: git(['rev-parse', 'HEAD^{tree}']),
    dirty: Boolean(git(['status', '--porcelain'])), host: hostname(), buildMode: 'source-api-and-vite-dev',
    proof: 'real-api-documents-finder-project-recent', http: [], cells: [], failure: null, cleanupFailures: [],
    limitations: ['Local-install bearer plus live refresh-session admission, not external UOA acceptance.',
      'N1 reachability/response evidence; no production-bundle or quiet-window latency claim.',
      'Aggregate requests include repeated Vite source graphs across full navigations; not an API request budget.',
      'Worker screenshots and assertions do not replace root personal review.'] }
  let api, admin, browser, fixture, primaryError
  const persist = () => writeFile(resolve(evidence, 'browser.json'), `${JSON.stringify(report, null, 2)}\n`)
  try {
    await mkdir(evidence, { recursive: true })
    assert.equal(report.dirty, false, 'serve an exact clean revision')
    assert.ok(existsSync(resolve(repoRoot, 'packages/client-core/dist/index.js')),
      'Build @nessie/client-core through Turbo before starting the source browser journey')
    await assertFreshServersAvailable()
    fixture = await seedDocumentsBrowser(prisma)
    api = await startApi({ reuseExisting: false })
    admin = await startAdmin({ reuseExisting: false })
    assert.equal((await fetch(`${API_URL}/api/health`)).status, 200)
    assert.ok((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'))
    const s = fixture
    const sessions = new Map()
    for (const [role, userId] of [['member', s.outsiderId], ['admin', s.adminId]]) {
      const session = await issueSessionToken({ org: s.organizationId, proj: s.projectId, team: s.teamId,
        sub: userId, roles: [role], providerId: 'local', providerType: 'local-bootstrap', tv: 0 },
      process.env.NESSIE_AUTH_SECRET, 3600)
      await prisma.refreshToken.create({ data: { expiresAt: new Date(Date.now() + 3600_000),
        familyId: session.sessionId, providerId: 'local', providerType: 'local-bootstrap', sessionId: session.sessionId,
        tokenHash: randomUUID(), userId } })
      sessions.set(role, session.token)
    }
    const request = async (path, status = 200, role = 'member') => {
      const response = await fetch(`${API_URL}${path}`, { headers: { authorization: `Bearer ${sessions.get(role)}` } })
      const bytes = Buffer.from(await response.arrayBuffer())
      report.http.push({ path, role, status: response.status, decodedResponseBytes: bytes.length })
      assert.equal(response.status, status, `${path}: HTTP ${response.status}`)
      return status === 200 ? JSON.parse(bytes.toString('utf8')).data : null
    }
    const rows = await request(`/api/knowledge-base/spaces/${s.spaceId}/page-summaries`)
    assert.ok(rows.some(row => row.id === s.ordinaryId) && rows.some(row => row.id === s.sourceEntitledId))
    assert.ok(!rows.some(row => [s.deniedId, s.foreignId].includes(row.id)))
    assert.equal(rows.find(row => row.id === s.releasedId)?.title, 'Reviewed project publication')
    assert.ok(rows.every(row => [row.latestVersion, row.publishedVersion].every(version => !version
      || (version.body === null && version.bodyRef === null && version.changeComment === null))))
    const recent = await request(`/api/knowledge-base/recent-pages?projectId=${s.projectId}&limit=5`)
    assert.ok(recent.some(row => row.id === s.ordinaryId) && !recent.some(row => row.id === s.deniedId))
    const latest = await request('/api/knowledge-base/latest')
    assert.ok(latest.some(row => row.id === s.ordinaryId)
      && !latest.some(row => [s.deniedId, s.foreignId].includes(row.id)))
    const shared = await request(`/api/knowledge-base/spaces/${s.privateSpaceId}/page-summaries?sharedRootPageId=${s.sharedId}`)
    assert.deepEqual(shared.map(row => row.id), [s.sharedId])
    // accessSpace deliberately makes another team's space indistinguishable from missing.
    await request(`/api/knowledge-base/spaces/${s.foreignSpaceId}/page-summaries`, 404)
    await request(`/api/knowledge-base/recent-pages?projectId=${s.foreignProjectId}&limit=5`, 404)
    await request(`/api/knowledge-base/spaces/${s.foreignSpaceId}/page-summaries`, 404, 'admin')
    await request(`/api/knowledge-base/recent-pages?projectId=${s.foreignProjectId}&limit=5`, 404, 'admin')
    browser = await launchBrowser()
    for (const role of ['member', 'admin']) for (const viewport of ['desktop', 'phone']) {
      const context = await openViewportContext(browser, { name: viewport, token: sessions.get(role) })
      const { page, errors } = await context.newPage()
      const ledger = new RequestLedger()
      const detach = ledger.attach(page)
      const shots = []
      const shot = async stage => {
        const file = `${role}-${viewport}-${stage}.png`
        await page.screenshot({ path: resolve(evidence, file), animations: 'disabled' })
        shots.push(file)
      }
      const current = page.locator('[data-phone-navigation-layer="current"]')
      const constrained = role === 'member' && viewport === 'phone'
      const cdp = constrained ? await page.context().newCDPSession(page) : null
      const constrain = async enabled => {
        if (!cdp) return
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: enabled ? 4 : 1 })
        await cdp.send('Network.enable')
        await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: enabled ? 80 : 0,
          downloadThroughput: enabled ? 200_000 : -1, uploadThroughput: enabled ? 93_750 : -1 })
      }
      try {
        await page.goto(`${ADMIN_URL}/knowledge-base/spaces/${s.spaceId}?view=tree`, { waitUntil: 'domcontentloaded' })
        await current.locator(`[data-finder-row="${s.folderId}"]`).first().waitFor()
        await current.getByText('Reviewed project publication', { exact: true }).filter({ visible: true }).first().waitFor()
        assert.equal(await current.getByText('Denied older-history title', { exact: true }).count(), 0)
        await shot('finder-tree')
        await current.getByText('Reviewed project publication', { exact: true }).filter({ visible: true }).first()
          .scrollIntoViewIfNeeded()
        await shot('published-caption')
        await constrain(true)
        await current.locator(`[data-finder-row="${s.folderId}"]`).first().click()
        await current.locator(`[data-finder-row="${s.ordinaryId}"]`).first().click()
        await current.getByRole('heading', { name: 'Ordinary project note', exact: true }).filter({ visible: true }).first().waitFor()
        await shot('document-reader')
        await constrain(false)
        await page.goto(`${ADMIN_URL}/projects/${s.projectId}/docs/spaces/${s.spaceId}/items/${s.folderId}/${s.ordinaryId}`,
          { waitUntil: 'domcontentloaded' })
        await current.getByRole('heading', { name: 'Ordinary project note', exact: true }).filter({ visible: true }).first().waitFor()
        await page.reload({ waitUntil: 'domcontentloaded' })
        await current.getByRole('heading', { name: 'Ordinary project note', exact: true }).filter({ visible: true }).first().waitFor()
        await shot('project-docs-reload')
        await page.goto(`${ADMIN_URL}/projects/${s.projectId}`, { waitUntil: 'domcontentloaded' })
        const recentDoor = current.getByRole('button').filter({ hasText: 'Ordinary project note', visible: true }).first()
        await recentDoor.waitFor()
        assert.equal(await current.getByText('Denied older-history title', { exact: true }).count(), 0)
        await recentDoor.scrollIntoViewIfNeeded()
        await shot('project-recent')
        await constrain(true)
        await recentDoor.click()
        await current.getByRole('heading', { name: 'Ordinary project note', exact: true }).filter({ visible: true }).first().waitFor()
        await shot('recent-doorway-reader')
        assert.deepEqual(errors, [])
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
        await detach()
        report.cells.push({ role, viewport, errors, screenshots: shots, screenshotsInspected: false,
          profile: constrained ? '4x-CPU-80ms-200kBps-owning-interactions' : 'standard',
          sourceBoot: 'unthrottled full-page navigation', requests: ledger.summary(),
          apiAndStreamRequests: ledger.records.filter(row => ['api', 'stream', 'websocket'].includes(row.category)) })
        console.log(`PERF04 browser ${role}/${viewport}: Finder, reader, Project Docs reload and Recent doorway passed`)
      } catch (error) {
        await shot('failure').catch(() => {})
        report.failure = { stage: 'browser', role, viewport, name: error.name, message: error.message, requests: ledger.summary() }
        throw error
      } finally { await context.close() }
    }
    if (manualReview) {
      report.manualReview = Object.fromEntries(['organizationId', 'projectId', 'teamId', 'spaceId', 'folderId',
        'ordinaryId', 'sourceEntitledId', 'deniedId', 'releasedId', 'sharedId', 'privateSpaceId', 'outsiderId', 'adminId']
        .map(key => [key, s[key]]))
      Object.assign(report.manualReview, { adminUrl: ADMIN_URL, apiUrl: API_URL, releaseFile: resolve(evidence, 'review-complete') })
      await persist()
      console.log(`PERF04_MANUAL_REVIEW_READY ${JSON.stringify(report.manualReview)}`)
      while (!existsSync(report.manualReview.releaseFile)) await new Promise(done => setTimeout(done, 1000))
    }
  } catch (error) {
    primaryError = error
    report.failure ??= { stage: 'setup-http', name: error.name, code: error.code ?? null,
      ...(error instanceof assert.AssertionError ? { message: error.message } : {}) }
  } finally {
    for (const [phase, action] of [['browser', () => browser?.close()], ['admin', () => stopProcess(admin)],
      ['api', () => stopProcess(api)], ['fixture', () => fixture?.cleanup()], ['disconnect', () => prisma.$disconnect()]]) {
      try { await action() }
      catch (error) { report.cleanupFailures.push({ phase, name: error.name, code: error.code ?? null }) }
    }
    await persist()
  }
  if (report.failure) throw primaryError
  assert.deepEqual(report.cleanupFailures, [])
  return report
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { evidence: { type: 'string' }, 'manual-review': { type: 'boolean' } } })
  try { await runDocumentsBrowser({ evidence: values.evidence, manualReview: values['manual-review'] }) }
  catch (error) { console.error(JSON.stringify({ proof: 'documents-browser-failed', name: error.name, code: error.code ?? null })); process.exitCode = 1 }
}
