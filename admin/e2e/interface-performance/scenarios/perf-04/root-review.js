// Root drives the retained real-API fixture independently; credentials stay in memory.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { PrismaClient } from '@prisma/client'
import { issueSessionToken } from '../../../../../api/src/auth/session.ts'
import { launchBrowser, openViewportContext } from '../../../navigation/lib/browser.mjs'
import { ADMIN_URL, API_URL, REPO_ROOT } from '../../../navigation/lib/config.mjs'
import { waitForStackSettled } from '../../../navigation/lib/freeze.mjs'

const evidence = process.env.PERF_REVIEW_EVIDENCE
const manifest = process.env.PERF_REVIEW_FIXTURE_MANIFEST
assert.ok(evidence && manifest && isAbsolute(evidence) && relative(REPO_ROOT, evidence).startsWith('..'))
assert.equal(process.env.NESSIE_API_PORT, '6014')
assert.equal(process.env.NESSIE_ADMIN_PORT, '6015')
const fixture = JSON.parse(await readFile(manifest, 'utf8'))
assert.equal(fixture.revision, process.env.PERF_REVIEW_SOURCE_REVISION)
assert.equal(fixture.dirty, false)
assert.equal(fixture.buildMode, 'source-api-and-vite-dev')
const scope = fixture.manualReview
assert.ok(scope?.outsiderId && scope.adminId && scope.ordinaryId)
const environment = JSON.parse(execFileSync('docker', ['inspect', '--format', '{{json .Config.Env}}',
  'nessie-local-postgres'], { encoding: 'utf8', windowsHide: true }))
const variable = name => environment.find(entry => entry.startsWith(`${name}=`))?.slice(name.length + 1)
const database = new URL('postgresql://127.0.0.1:55432/nessie_interface_perf_20261016_04')
database.username = variable('POSTGRES_USER') || 'nessie'
database.password = variable('POSTGRES_PASSWORD')
const prisma = new PrismaClient({ datasources: { db: { url: database.href } } })
const report = { sourceRevision: fixture.revision, sourceTree: fixture.tree, reviewer: 'root',
  driverRevision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  proof: 'root-driven-headless-real-api-local-bootstrap', timingAccepted: false,
  screenshotsInspected: false, cells: [], http: [], failure: null }
let browser, stage = 'preflight', currentRole, currentViewport
try {
  await mkdir(evidence, { recursive: true })
  assert.equal((await fetch(`${API_URL}/api/health`)).status, 200)
  assert.ok((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'))
  browser = await launchBrowser()
  for (const [role, userId] of [['member', scope.outsiderId], ['admin', scope.adminId]]) {
    currentRole = role
    stage = 'existing-session'
    const session = await prisma.refreshToken.findFirstOrThrow({ where: { userId, revokedAt: null,
      expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' }, select: { sessionId: true } })
    const token = (await issueSessionToken({ org: scope.organizationId, proj: scope.projectId, team: scope.teamId,
      sub: userId, roles: [role], providerId: 'local', providerType: 'local-bootstrap', tv: 0 },
    'perf04-synthetic-local-session-authority', 3600, session.sessionId)).token
    const request = async (path, expected = 200) => {
      stage = `http:${path}`
      const response = await fetch(`${API_URL}${path}`, { headers: { authorization: `Bearer ${token}` } })
      const bytes = Buffer.from(await response.arrayBuffer())
      report.http.push({ role, path, status: response.status, decodedResponseBytes: bytes.length })
      assert.equal(response.status, expected)
      return expected === 200 ? JSON.parse(bytes.toString('utf8')).data : null
    }
    const rows = await request(`/api/knowledge-base/spaces/${scope.spaceId}/page-summaries`)
    assert.ok(rows.some(row => row.id === scope.ordinaryId))
    assert.equal(rows.some(row => row.id === scope.sourceEntitledId), role === 'member')
    assert.ok(!rows.some(row => row.id === scope.deniedId))
    assert.equal(rows.find(row => row.id === scope.releasedId)?.title, 'Reviewed project publication')
    assert.ok(rows.every(row => [row.latestVersion, row.publishedVersion].every(version => !version
      || version.body === null && version.bodyRef === null && version.changeComment === null)))
    const latest = await request('/api/knowledge-base/latest')
    assert.ok(latest.some(row => row.id === scope.ordinaryId) && !latest.some(row => row.id === scope.deniedId))
    const recent = await request(`/api/knowledge-base/recent-pages?projectId=${scope.projectId}&limit=5`)
    assert.ok(recent.some(row => row.id === scope.ordinaryId) && !recent.some(row => row.id === scope.deniedId))
    if (role === 'member') {
      const shared = await request(`/api/knowledge-base/spaces/${scope.privateSpaceId}/page-summaries`
        + `?sharedRootPageId=${scope.sharedId}`)
      assert.deepEqual(shared.map(row => row.id), [scope.sharedId])
    }
    for (const path of new Set(fixture.http.filter(row => row.status === 404).map(row => row.path))) {
      await request(path, 404)
    }
    for (const viewport of ['desktop', 'phone']) {
      currentViewport = viewport
      const context = await openViewportContext(browser, { name: viewport, token })
      const { page, errors } = await context.newPage()
      const http = [], shots = []
      page.on('response', response => {
        const url = new URL(response.url())
        if (url.pathname.startsWith('/api/')) http.push({ method: response.request().method(),
          path: url.pathname, status: response.status() })
      })
      const current = page.locator('[data-phone-navigation-layer="current"]')
      const visible = text => current.getByText(text, { exact: true }).filter({ visible: true }).first()
      const shot = async name => {
        await waitForStackSettled(page)
        const geometry = await page.evaluate(() => ({ documentWidth: document.documentElement.scrollWidth,
          viewportWidth: innerWidth }))
        assert.ok(geometry.documentWidth <= geometry.viewportWidth + 1)
        const file = `${role}-${viewport}-${name}.png`
        await page.screenshot({ path: resolve(evidence, file), animations: 'disabled' })
        shots.push({ file, ...geometry })
      }
      const go = path => page.goto(`${ADMIN_URL}${path}`, { waitUntil: 'domcontentloaded' })
      try {
        stage = 'latest'
        await go('/knowledge-base/latest')
        await visible('Ordinary project note').waitFor()
        assert.equal(await visible('Denied older-history title').count(), 0)
        await shot('latest')
        stage = 'finder-caption'
        await go(`/knowledge-base/spaces/${scope.spaceId}?view=tree`)
        await visible('Reviewed project publication').waitFor()
        await visible('Reviewed project publication').scrollIntoViewIfNeeded()
        assert.equal(await visible('Denied older-history title').count(), 0)
        await shot('finder-caption')
        stage = 'finder-reader'
        const folder = current.locator(`[data-finder-row="${scope.folderId}"]`).first()
        await folder.scrollIntoViewIfNeeded()
        await folder.click()
        await current.locator(`[data-finder-row="${scope.ordinaryId}"]`).first().click()
        const heading = () => current.getByRole('heading', { name: 'Ordinary project note', exact: true })
          .filter({ visible: true }).first()
        const waitForDocument = async () => {
          await heading().waitFor()
          await visible('Opened through the real document reader.').waitFor()
        }
        await waitForDocument()
        await shot('finder-reader')
        stage = 'project-docs-reload'
        await go(`/projects/${scope.projectId}/docs/spaces/${scope.spaceId}/items/${scope.folderId}/${scope.ordinaryId}`)
        await waitForDocument()
        await page.reload({ waitUntil: 'domcontentloaded' })
        await waitForDocument()
        await shot('project-docs-reload')
        stage = 'project-recent'
        await go(`/projects/${scope.projectId}`)
        const doorway = current.getByRole('button').filter({ hasText: 'Ordinary project note', visible: true }).first()
        await doorway.waitFor()
        await doorway.scrollIntoViewIfNeeded()
        assert.equal(await visible('Denied older-history title').count(), 0)
        await shot('project-recent')
        stage = 'recent-reader'
        await doorway.click()
        await waitForDocument()
        await shot('recent-reader')
        assert.deepEqual(errors, [])
        report.cells.push({ role, viewport, errors, http, screenshots: shots })
        console.log(`ROOT_PERF04 ${role}/${viewport}: Latest, caption, reader, reload and Recent passed`)
      } catch (error) {
        await shot('failure').catch(() => {})
        report.failure = { stage, role, viewport, name: error.name, code: error.code ?? null, errors, http }
        throw error
      } finally { await context.close() }
    }
  }
} catch (error) {
  report.failure ??= { stage, role: currentRole, viewport: currentViewport, name: error.name, code: error.code ?? null }
  throw error
} finally {
  await browser?.close()
  await prisma.$disconnect()
  await writeFile(resolve(evidence, 'root-review.json'), `${JSON.stringify(report, null, 2)}\n`)
}
