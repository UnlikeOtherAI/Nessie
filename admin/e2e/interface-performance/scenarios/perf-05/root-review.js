// Root's headless interaction with the retained PERF-05 real-API fixture.
// Session material stays in memory; only aggregate HTTP facts and pixels leave it.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const dependencyRoot = process.env.PERF_REVIEW_DEPENDENCY_ROOT
const evidence = process.env.PERF_REVIEW_EVIDENCE
const fixtureManifest = process.env.PERF_REVIEW_FIXTURE_MANIFEST
assert.ok(dependencyRoot && evidence && fixtureManifest,
  'Explicit dependency, durable evidence and retained fixture manifest paths are required')
const fixtureReport = JSON.parse(await readFile(fixtureManifest, 'utf8'))
assert.equal(fixtureReport.buildMode, 'source-api-and-vite-dev')
assert.equal(fixtureReport.dirty, false)
assert.ok(fixtureReport.manualReview?.memberId && fixtureReport.manualReview?.adminId)
const require = createRequire(resolve(dependencyRoot, 'package.json'))
const { chromium } = require('playwright-core')
const { PrismaClient } = require('@prisma/client')
const { tsImport } = require('tsx/esm/api')
const { issueSessionToken } = await tsImport(pathToFileURL(resolve(dependencyRoot,
  'api/src/auth/session.ts')).href, import.meta.url)
const environment = JSON.parse(execFileSync('docker', ['inspect', '--format', '{{json .Config.Env}}',
  'nessie-local-postgres'], { encoding: 'utf8' }))
const variable = (name) => environment.find((entry) => entry.startsWith(`${name}=`))?.slice(name.length + 1)
const database = new URL('postgresql://127.0.0.1:55432/nessie_interface_perf_20261016_05')
database.username = variable('POSTGRES_USER') || 'nessie'
database.password = variable('POSTGRES_PASSWORD')
const prisma = new PrismaClient({ datasources: { db: { url: database.href } } })
const scope = Object.fromEntries(['organizationId', 'projectId', 'teamId', 'channelId', 'boardId', 'epicId']
  .map((key) => [key, fixtureReport.manualReview[key]]))
const origin = 'http://127.0.0.1:6025'
const report = { sourceRevision: fixtureReport.revision, sourceTree: fixtureReport.tree,
  reviewer: 'root', proof: 'root-driven-headless-real-api-local-bootstrap', scope,
  timingAccepted: false, cells: [], screenshotsInspected: false }
let browser
try {
  await mkdir(evidence, { recursive: true })
  browser = await chromium.launch({ headless: true,
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) })
  for (const [role, userId] of [['member', fixtureReport.manualReview.memberId],
    ['admin', fixtureReport.manualReview.adminId]]) {
    const session = await prisma.refreshToken.findFirstOrThrow({ where: { userId, revokedAt: null },
      orderBy: { createdAt: 'desc' }, select: { sessionId: true } })
    const token = (await issueSessionToken({ org: scope.organizationId, proj: scope.projectId, team: scope.teamId,
      sub: userId, roles: [role], providerId: 'local', providerType: 'local-bootstrap', tv: 0 },
    'perf05-synthetic-local-session-authority', 3600, session.sessionId)).token
    for (const [viewport, width, height] of [['desktop', 1280, 800], ['phone', 390, 844]]) {
      const context = await browser.newContext({ viewport: { width, height }, hasTouch: viewport === 'phone' })
      await context.addInitScript((value) => localStorage.setItem('nessie.admin.token', value), token)
      const page = await context.newPage()
      page.setDefaultTimeout(60_000)
      page.setDefaultNavigationTimeout(120_000)
      const errors = [], http = [], shots = []
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('response', (response) => {
        if (new URL(response.url()).pathname.startsWith('/api/')) http.push({
          method: response.request().method(), path: new URL(response.url()).pathname, status: response.status(),
        })
      })
      const shot = async (stage) => {
        const name = `${role}-${viewport}-${stage}.png`
        await page.screenshot({ path: resolve(evidence, name), animations: 'disabled' })
        shots.push(name)
      }
      try {
        await page.goto(`${origin}/channels`, { waitUntil: 'domcontentloaded' })
        const detail = await page.evaluate(async (channelId) => {
          const response = await fetch(`/api/channels/${channelId}`, { headers: {
            authorization: `Bearer ${localStorage.getItem('nessie.admin.token')}`,
          } })
          if (response.status !== 200) throw new Error(`Channel admission ${response.status}`)
          return (await response.json()).data
        }, scope.channelId)
        const doorway = page.getByRole('link', { name: detail.channel.label, exact: true })
          .or(page.getByRole('button', { name: detail.channel.label, exact: true })).filter({ visible: true }).first()
        await doorway.waitFor()
        await shot('channels')
        await doorway.click()
        await page.getByText('Performance channel question', { exact: true }).waitFor()
        const composers = page.locator('[contenteditable="true"]').filter({ visible: true })
        if (detail.viewerIsMember) await composers.first().waitFor()
        else assert.equal(await composers.count(), 0)
        await shot('channel')
        await page.goto(`${origin}/projects/${scope.projectId}/board?board=${scope.boardId}&view=list`,
          { waitUntil: 'domcontentloaded' })
        await page.locator('[data-board-list]').waitFor()
        await page.getByText('Visible performance epic', { exact: true }).filter({ visible: true }).first().waitFor()
        assert.equal(await page.getByText('Performance card 2', { exact: true }).count(), 0)
        await shot('board')
        const documentsRead = page.waitForResponse((response) =>
          new URL(response.url()).pathname === `/api/knowledge-base/tasks/${scope.epicId}/pages`)
        await page.locator(`[data-board-list-item="${scope.epicId}"] > .board-list-row`)
          .getByText('Visible performance epic', { exact: true }).click()
        const dialog = page.getByRole('dialog', { name: 'Task details' })
        await dialog.waitFor()
        await shot('epic-top')
        const children = dialog.locator('[data-task-epic-ticket]')
        await children.first().waitFor()
        assert.equal((await documentsRead).status(), 200, 'the ordinary task Docs policy must admit this fixture')
        const titles = await children.allTextContents()
        assert.ok(titles.length > 0)
        for (const title of titles) {
          const number = Number(title.match(/Performance card (\d+)/)?.[1])
          assert.ok(Number.isInteger(number) && [0, 2, 6, 9].includes((number - 1) % 10),
            'Every displayed child must belong to an entitled fixture kind')
        }
        await children.first().scrollIntoViewIfNeeded()
        await shot('epic-children')
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)
        assert.equal(overflow, false)
        assert.deepEqual(errors, [])
        report.cells.push({ role, viewport, viewerIsMember: detail.viewerIsMember,
          visibleEpicChildren: titles.length, overflow, errors, http, screenshots: shots })
        console.log(`ROOT_PERF05 ${role}/${viewport}: ${titles.length} entitled epic children, no page errors`)
      } catch (error) {
        await shot('failure').catch(() => {})
        report.failure = { role, viewport, message: error.message, errors, http, screenshots: shots }
        throw error
      } finally { await context.close() }
    }
  }
} finally {
  await browser?.close()
  await prisma.$disconnect()
  await writeFile(resolve(evidence, 'root-review.json'), `${JSON.stringify(report, null, 2)}\n`)
}
