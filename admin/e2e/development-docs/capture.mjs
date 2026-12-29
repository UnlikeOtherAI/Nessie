import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { clickTab } from '../navigation/lib/page.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * Raw screenshots for the public Development guide and article, over invented
 * demo data: the Dev section's approval card (./fixture.tsx) at 1280 and
 * 390 px, and a computer's People tab (the executor-detail fixture, with this
 * script's own demo answers). Pictures land in the ignored `.artifacts/`;
 * the published WebP copies are made from them by hand with ffmpeg.
 * Before using the pictures, verify the pending and already answered states
 * with ?page=watch and ?page=watch&answered=1. The list must show both
 * active Harbour sessions in the Work page's unified catalogue.
 */
const output = resolve(REPO_ROOT, '.artifacts/development-docs')
const executorId = '33333333-3333-4333-8333-333333333333'
const ownerId = '11111111-1111-4111-8111-111111111111'
const samId = '88888888-8888-4888-8888-888888888888'
const projectId = '99999999-9999-4999-8999-999999999999'
const timestamp = '2026-11-09T09:00:00.000Z'

const computerMocks = async (context) => {
  const executor = { id: executorId, label: 'Build Mac', profiles: ['coding_session'], status: 'online',
    scope: { kind: 'private', organizationId: '22222222-2222-4222-8222-222222222222' }, pairedByViewer: true,
    viewerAccess: { kind: 'owner' }, sharedWithTeam: true,
    authorizationRevision: 1, createdAt: timestamp, updatedAt: timestamp, lastSeenAt: timestamp }
  const sharing = { executorId, teamId: '77777777-7777-4777-8777-777777777777', ownerUserId: ownerId, everyone: false,
    people: [{ userId: ownerId, name: 'Alex', role: 'admin' }, { userId: samId, name: 'Sam', role: 'use' }],
    projects: [{ projectId, name: 'Harbour website' }],
    availablePeople: [{ userId: '12121212-1212-4212-8212-121212121212', name: 'Jordan' }],
    availableProjects: [{ projectId: '13131313-1313-4313-8313-131313131313', name: 'Harbour app' }] }
  const access = { executorId, canManage: true,
    effectiveAccess: { privateAssignment: 'admin', projectRole: null, organizationRole: 'member' },
    privateAssignments: [{ principalKind: 'user', userId: ownerId, role: 'admin' }], operationGrants: [],
    descriptorRevisions: [{ revision: 3, profiles: ['coding_session'], operationKeys: ['file.read'],
      commandAllowlist: ['claude', 'codex', 'git', 'pnpm'], workspaceFolders: ['harbour-web'], reviewStatus: 'active',
      localPolicyDigest: `sha256:${'a'.repeat(64)}` }],
    localMcp: [], sessions: [] }
  const page = (data) => ({ data, meta: { total: data.length, hasMore: false, prevCursor: null, nextCursor: null } })
  await context.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    const respond = (data) => route.fulfill({ json: { data } })
    if (path === '/api/v1/executors') return respond([executor])
    if (path === '/api/v1/executors/executor-sessions') return route.fulfill({ json: page([]) })
    if (path.endsWith('/coding-sessions')) return respond({ canClose: true, sessions: [] })
    if (path.endsWith('/sharing')) return respond(sharing)
    if (path.endsWith('/access')) return respond(access)
    if (path.endsWith('/agents') && path.startsWith('/api/v1/executors/')) return route.fulfill({ json: page([]) })
    if (path.endsWith('/leases')) return respond([])
    if (path.endsWith('/standing-policies')) return respond({ policies: [] })
    if (path === '/api/v1/executors/executor-workspace-reviews/mine') return respond([])
    if (path === '/api/v1/agents') return respond([])
    if (path === '/api/v1/identity/users') return respond([{ id: ownerId, displayName: 'Alex' }, { id: samId, displayName: 'Sam' }])
    if (path === '/api/v1/inference/local/hosts') return respond({ hosts: [] })
    if (decodeURIComponent(path).startsWith('/api/v1/identity/accounts/computer:')) {
      return respond({ agents: [{ agentId: 'aaaa0000-0000-4000-8000-000000000001', allowed: true, name: 'CTO',
        role: null, tools: null, visibility: 'team' }], canManage: true, manageReason: null, rule: 'listed',
      subjectId: `computer:${executorId}`, toolsLabel: null })
    }
    console.warn(`unmocked ${route.request().method()} ${path}`)
    return route.fulfill({ status: 500, json: { error: { code: 'UNEXPECTED', message: path } } })
  })
}

const admin = await startAdmin()
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  for (const [width, height] of [[1280, 720], [390, 844]]) {
    const context = await browser.newContext({ deviceScaleFactor: 1, hasTouch: width === 390, locale: 'en-GB',
      viewport: { height, width } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    await page.goto(`${ADMIN_URL}/e2e/development-docs/index.html?page=watch`, { timeout: 120_000 })
    const request = page.getByTestId('dev-request-req-tests')
    const title = request.getByRole('heading', { name: 'Run the booking tests', exact: true })
    const approve = request.getByRole('button', { name: 'Approve', exact: true })
    const earlier = page.getByTestId('dev-requests-earlier')
    await title.waitFor({ timeout: 90_000 })
    assert.equal(await earlier.count(), 0)
    await request.getByText('Needs you', { exact: true }).waitFor()
    await approve.waitFor()
    assert.equal(await approve.isEnabled(), true)
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ animations: 'disabled', path: resolve(output, `session-approval-${width}.png`) })
    await page.screenshot({ animations: 'disabled', fullPage: true, path: resolve(output, `session-approval-${width}-full.png`) })
    // A separate synthetic read, with no submission or command.
    await page.goto(`${ADMIN_URL}/e2e/development-docs/index.html?page=watch&answered=1`, { timeout: 120_000 })
    // Requests already answered before opening the page are in the folded
    // history. A decision made on this page would remain above the composer.
    const history = earlier.getByText('1 earlier request', { exact: true })
    await history.waitFor()
    assert.equal(await earlier.getAttribute('open'), null)
    assert.equal(await request.isVisible(), false)
    await history.click()
    await earlier.getByTestId('dev-request-req-tests').waitFor()
    await title.waitFor()
    await request.getByText('Answered', { exact: true }).waitFor()
    await request.getByText('Answered in Claude Code on Build Mac.', { exact: true }).waitFor()
    assert.equal(await request.getByRole('button').count(), 0)
    if (width === 1280) {
      await page.goto(`${ADMIN_URL}/e2e/development-docs/index.html`, { timeout: 120_000 })
      const main = page.getByRole('main')
      await main.getByText('All coding sessions', { exact: true }).waitFor({ timeout: 90_000 })
      const sessions = main.locator('[data-unified-chronological-list]')
      await sessions.getByText('HAR-42 Opening hours on the booking page', { exact: true }).waitFor()
      await sessions.getByText('HAR-39 Faster availability search', { exact: true }).waitFor()
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ animations: 'disabled', path: resolve(output, 'dev-list-1280.png') })
    }
    assert.deepEqual(errors, [])
    await context.close()
  }
  const context = await browser.newContext({ locale: 'en-GB', viewport: { height: 900, width: 1280 } })
  await computerMocks(context)
  const detail = await context.newPage()
  detail.on('pageerror', (error) => console.error(`page error: ${error}`))
  await detail.goto(`${ADMIN_URL}/e2e/executor-detail/index.html`, { timeout: 120_000 })
  await detail.getByRole('heading', { name: 'Build Mac', exact: true }).waitFor({ timeout: 90_000 })
  await clickTab(detail, 'Computer sections', 'People')
  await detail.getByText('Harbour website').first().waitFor({ timeout: 30_000 })
  await detail.waitForTimeout(800)
  await detail.screenshot({ animations: 'disabled', fullPage: true, path: resolve(output, 'computer-people-1280.png') })
  await clickTab(detail, 'Computer sections', 'Agents')
  await detail.waitForTimeout(1500)
  await detail.screenshot({ animations: 'disabled', fullPage: true, path: resolve(output, 'computer-agents-1280.png') })
  await context.close()
} finally {
  await browser.close()
  await stopProcess(admin)
}
