import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { isAbsolute, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { PrismaClient } from '@prisma/client'
import { issueSessionToken } from '../../../../../api/src/auth/session.ts'
import { seedDirectoryBoardPerformance } from '../../../../../api/test/directory-board-performance-fixture.ts'
import { launchBrowser, openViewportContext } from '../../../navigation/lib/browser.mjs'
import { ADMIN_URL, API_URL } from '../../../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, startApi, stopProcess } from '../../../navigation/lib/servers.mjs'
import { RequestLedger } from '../../harness/request-ledger.mjs'

/** Authenticated owning surfaces, real API/database, ordinary Vite hot reload. */
export const runBrowserEvaluation = async ({ evidence, manualReview = false }) => {
  assert.ok(evidence && isAbsolute(evidence), 'Use an absolute durable evidence path')
  assert.equal(new URL(process.env.DATABASE_URL).pathname.slice(1), 'nessie_interface_perf_20261016_05')
  assert.equal(process.env.NESSIE_API_PORT, '6024')
  assert.equal(process.env.NESSIE_ADMIN_PORT, '6025')
  process.env.NAV_E2E_ADMIN_MODE = 'dev'
  process.env.NAV_E2E_HEADED = '0'
  process.env.NESSIE_AUTH_SECRET ??= 'perf05-synthetic-local-session-authority'
  const prisma = new PrismaClient()
  let api, admin, browser, fixture
  const report = { revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    tree: execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { encoding: 'utf8' }).trim(),
    dirty: Boolean(execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim()),
    host: hostname(), recordedAt: new Date().toISOString(), buildMode: 'source-api-and-vite-dev',
    proof: 'authenticated-real-api-headless-browser', cells: [], httpReads: [], limitations: [
      'Synthetic local-install identity uses the real bearer and live refresh-session admission.',
      'This journey does not claim live external UOA HTTP latency.',
    ] }
  const request = async (path, token) => {
    const response = await fetch(`${API_URL}${path}`, { headers: { authorization: `Bearer ${token}` } })
    assert.equal(response.status, 200, `${path}: HTTP ${response.status}`)
    const bytes = Buffer.from(await response.arrayBuffer())
    report.httpReads.push({ path, status: response.status, responseBodyBytes: bytes.length })
    return JSON.parse(bytes.toString('utf8')).data
  }
  const session = async (s, userId, role) => {
    const issued = await issueSessionToken({ org: s.organizationId, proj: s.projectId, team: s.teamId,
      sub: userId, roles: [role], providerId: 'local', providerType: 'local-bootstrap', tv: 0 },
    process.env.NESSIE_AUTH_SECRET, 3600)
    await prisma.refreshToken.create({ data: {
      expiresAt: new Date(Date.now() + 3600_000), familyId: issued.sessionId,
      providerId: 'local', providerType: 'local-bootstrap', sessionId: issued.sessionId,
      tokenHash: randomUUID(), userId,
    } })
    return issued.token
  }
  try {
    await mkdir(evidence, { recursive: true })
    await assertFreshServersAvailable()
    api = await startApi({ reuseExisting: false })
    admin = await startAdmin({ reuseExisting: false })
    assert.equal((await fetch(`${API_URL}/api/health`)).status, 200)
    assert.ok((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'))
    browser = await launchBrowser()
    for (const count of [50, 500]) {
      fixture = await seedDirectoryBoardPerformance(prisma, count)
      const s = fixture
      await prisma.message.create({ data: { threadId: s.threadId, role: 'user', userId: s.insiderId,
        content: 'Performance channel question' } })
      for (const [role, userId] of [['member', s.outsiderId], ['admin', s.adminId]]) {
        const token = await session(s, userId, role)
        const read = await request(`/api/projects/${s.projectId}/boards/${s.board.id}/tasks`, token)
        const expectedIds = new Set([s.epicId, ...s.expected.map((row) => row.id)])
        assert.ok(read.tasks.every((task) => expectedIds.has(task.id)))
        const visibleCard = read.tasks.find((task) => task.id !== s.epicId)
        assert.ok(visibleCard?.title, 'the admitted page must contain an ordinary readable card')
        const channels = await request('/api/channels', token)
        await request(`/api/knowledge-base/tasks/${s.epicId}/pages`, token)
        const entry = await request(`/api/channels/${s.channelId}`, token)
        assert.equal(entry.access, 'full')
        const detail = entry.channel
        assert.equal(channels.find((channel) => channel.id === s.channelId)?.lastMessageAt, detail.lastMessageAt)
        assert.ok(!channels.some((channel) => channel.teamId === s.foreignTeamId))
        for (const viewport of ['desktop', 'phone']) {
          const context = await openViewportContext(browser, { name: viewport, token })
          const { page, errors } = await context.newPage()
          const ledger = new RequestLedger()
          const detach = ledger.attach(page)
          const constrained = count === 50 && role === 'member' && viewport === 'phone'
          const cdp = constrained ? await page.context().newCDPSession(page) : null
          const constrain = async (enabled) => {
            if (!cdp) return
            await cdp.send('Emulation.setCPUThrottlingRate', { rate: enabled ? 4 : 1 })
            await cdp.send('Network.enable')
            await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: enabled ? 80 : 0,
              downloadThroughput: enabled ? 200_000 : -1, uploadThroughput: enabled ? 93_750 : -1 })
          }
          report.activeCell = { cards: count, role, viewport, stage: 'source-boot' }
          try {
            await page.goto(`${ADMIN_URL}/channels`, { waitUntil: 'domcontentloaded' })
            const channelDoor = page.getByRole('link', { name: detail.label, exact: true })
              .or(page.getByRole('button', { name: detail.label, exact: true })).filter({ visible: true }).first()
            await channelDoor.waitFor()
            // Vite's source dependency graph is not a production cold bundle.
            // Constrain the owning interactions after that graph has booted.
            await constrain(true)
            report.activeCell.stage = 'channel-board-epic-interactions'
            await page.screenshot({ path: resolve(evidence, `${count}-${role}-${viewport}-channels.png`), animations: 'disabled' })
            await channelDoor.click()
            await page.getByText('Performance channel question', { exact: true }).waitFor()
            const composers = page.locator('[contenteditable="true"]').filter({ visible: true })
            if (entry.viewerIsMember) await composers.first().waitFor()
            else assert.equal(await composers.count(), 0, 'management access does not permit posting without joining')
            await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== 'running'))
            await page.screenshot({ path: resolve(evidence, `${count}-${role}-${viewport}-channel.png`), animations: 'disabled' })
            await constrain(false)
            report.activeCell.stage = 'board-source-boot'
            await page.goto(`${ADMIN_URL}/projects/${s.projectId}/board?board=${s.board.id}&view=list`,
              { waitUntil: 'domcontentloaded' })
            await page.locator('[data-board-list]').waitFor()
            await constrain(true)
            report.activeCell.stage = 'board-epic-interactions'
            await page.getByText('Visible performance epic', { exact: true }).filter({ visible: true }).first().waitFor()
            await page.getByText(visibleCard.title, { exact: true }).filter({ visible: true }).first().waitFor()
            assert.equal(await page.getByText('Performance card 2', { exact: true }).count(), 0, 'restricted run title is absent')
            await page.screenshot({ path: resolve(evidence, `${count}-${role}-${viewport}-board-list.png`), animations: 'disabled' })
            await page.locator(`[data-board-list-item="${s.epicId}"] > .board-list-row`)
              .getByText('Visible performance epic', { exact: true }).click()
            const dialog = page.getByRole('dialog', { name: 'Task details' })
            const children = dialog.locator('[data-task-epic-children]')
            const childRows = children.locator('[data-task-epic-ticket]')
            await childRows.first().waitFor()
            const epicChildIds = await childRows.evaluateAll((rows) => rows.map((row) => row.dataset.taskEpicTicket))
            assert.ok(epicChildIds.every((id) => s.expected.some((row) => row.id === id)),
              'loaded epic children match the independent visible-kind oracle')
            if (viewport === 'phone') await childRows.first().scrollIntoViewIfNeeded()
            await page.screenshot({ path: resolve(evidence, `${count}-${role}-${viewport}-epic.png`), animations: 'disabled' })
            assert.deepEqual(errors, [])
            await detach()
            report.cells.push({ cards: count, role, viewport, authorizedCards: read.tasks.length,
              viewerIsChannelMember: entry.viewerIsMember,
              renderedEpicChildIds: epicChildIds,
              failedRequests: ledger.records.filter((record) => record.state === 'failed').map((record) => ({
                url: record.url, category: record.category, failure: record.failure })),
              cacheCondition: 'fresh-browser-context', truncated: read.truncated,
              profile: constrained ? 'constrained-4x-80ms-200kBps-owning-interactions' : 'standard',
              sourceBoot: 'unthrottled-before-each-full-page-navigation',
              requests: ledger.summary(), screenshotsInspected: false })
            delete report.activeCell
          } catch (error) {
            report.failure = { message: error.message, cell: report.activeCell, requests: ledger.summary() }
            await page.screenshot({ path: resolve(evidence, `${count}-${role}-${viewport}-failure.png`) }).catch(() => {})
            throw error
          } finally { await context.close() }
        }
      }
      if (manualReview && count === 500) {
        report.manualReview = { organizationId: s.organizationId, projectId: s.projectId, teamId: s.teamId,
          channelId: s.channelId, boardId: s.board.id, epicId: s.epicId, memberId: s.outsiderId, adminId: s.adminId,
          adminUrl: ADMIN_URL, apiUrl: API_URL, releaseFile: resolve(evidence, 'review-complete') }
        await writeFile(resolve(evidence, 'browser.json'), `${JSON.stringify(report, null, 2)}\n`)
        console.log(`PERF05_MANUAL_REVIEW_READY ${JSON.stringify(report.manualReview)}`)
        // Keep this exact fixture and both owning servers until the reviewer
        // explicitly releases them. The marker carries no session material.
        while (!existsSync(report.manualReview.releaseFile)) await new Promise((done) => setTimeout(done, 1000))
        report.manualReview.releasedAt = new Date().toISOString()
      }
      await fixture.cleanup()
      fixture = null
    }
  } finally {
    await browser?.close()
    await stopProcess(admin)
    await stopProcess(api)
    await fixture?.cleanup()
    await prisma.$disconnect()
    await mkdir(evidence, { recursive: true })
    await writeFile(resolve(evidence, 'browser.json'), `${JSON.stringify(report, null, 2)}\n`)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const flag = process.argv.indexOf('--evidence')
  await runBrowserEvaluation({ evidence: flag < 0 ? undefined : process.argv[flag + 1],
    manualReview: process.argv.includes('--manual-review') })
}
