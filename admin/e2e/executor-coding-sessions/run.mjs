import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import {
  EXISTING_CODING_SESSION_OWNER_KEY,
  ExecutorAccessViewResponseSchema,
  ExecutorCodingSessionCloseBodySchema,
  ExecutorCodingSessionListResponseSchema,
} from '@nessie/schemas'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * The coding sessions open on a machine, as the people who manage it see
 * them (docs/executor-protocol/host-coding-sessions.md → "The executor page"):
 *
 * 1. The computer's Sessions tab lists each session: running now, then
 *    earlier — title, status, the agent driving it (when the reader may see
 *    it), the coding program, when it was last active and why it stopped.
 * 2. The person who paired the machine has Close on every row. Close posts
 *    exactly `{ownerKey, sessionId}` for that row, the row reads "Closing…"
 *    and loses its Close, and it goes once a later answer — the machine's
 *    next report — no longer carries it.
 * 3. Another administrator of the same machine sees the list and no Close,
 *    and is told who can.
 * 4. On a phone every row and its Close fit the width; a Close the API
 *    refuses because the session already left the report says so, and the
 *    list is read again.
 * 5. A report whose bridge was not asked for its sessions says exactly that,
 *    and the page asks the API for no coding-session list.
 * 6. A ticket's own session links its ticket and says whose standing access
 *    it runs under; one whose ticket this reader cannot open says only that a
 *    ticket's work runs there, with no link. Close is the same on both.
 *
 * Every API answer is the runner's, so this pins what is drawn for each
 * answer; which answer a person gets is `api/test/executor-coding-session-routes.test.ts`.
 */

const executorId = '33333333-3333-4333-8333-333333333333'
const organizationId = '22222222-2222-4222-8222-222222222222'
const ownerId = '11111111-1111-4111-8111-111111111111'
const now = Date.now()
const iso = (offsetMs) => new Date(now + offsetMs).toISOString()
const ownerKey = (letter) => `sha256:${letter.repeat(64)}`

const executor = {
  id: executorId, label: 'Workstation', profiles: ['workspace_sandbox'], status: 'online',
  scope: { kind: 'private', organizationId }, authorizationRevision: 1,
  createdAt: iso(-30 * 24 * 60 * 60_000), updatedAt: iso(-60_000), lastSeenAt: iso(-20_000),
}

const reported = [
  {
    sessionId: '99999999-9999-4999-8999-999999999991', ownerKey: ownerKey('a'), title: 'Fix the pricing page',
    status: 'working', agent: 'claude', root: 'nessie', updatedAt: iso(-60_000),
  },
  {
    sessionId: '99999999-9999-4999-8999-999999999992', ownerKey: ownerKey('b'),
    title: 'Summarise the benchmark results for the weekly report', status: 'waiting_for_input', agent: 'claude',
    root: 'nessie', updatedAt: iso(-7 * 60_000),
  },
  {
    sessionId: '99999999-9999-4999-8999-999999999993', ownerKey: ownerKey('c'), title: 'Migrate the billing tables',
    status: 'interrupted', reason: 'host_lost', agent: 'codex', root: 'billing', updatedAt: iso(-3 * 60 * 60_000),
  },
]
const [pricing, benchmarks, billing] = reported

const access = ExecutorAccessViewResponseSchema.parse({
  executorId, canManage: true,
  effectiveAccess: { privateAssignment: 'admin', projectRole: null, organizationRole: 'member' },
  privateAssignments: [{ principalKind: 'user', userId: ownerId, role: 'admin' }], operationGrants: [], sessions: [],
  descriptorRevisions: [{
    codingSessions: {
      agents: ['claude', 'codex'], allowedToolCount: 3, configDigest: `sha256:1a2b3c4d5e6f${'0'.repeat(52)}`,
      environmentNames: [], permissionMode: { claude: 'acceptEdits', codex: 'fullAuto' },
      rootNames: ['billing', 'nessie'], serverName: 'coding-sessions',
    },
    localPolicyDigest: `sha256:${'e'.repeat(64)}`,
    mcpServers: ['coding-sessions'],
    operationKeys: ['mcp.tools', 'mcp.call'],
    profiles: ['workspace_sandbox'],
    reviewStatus: 'active',
    revision: 4,
    workspaceFolders: ['projects'],
  }],
  localMcp: [{
    available: true, codingSessions: reported, observedAt: iso(-2 * 60_000), server: 'coding-sessions', toolCount: 8,
  }],
  localMcpObservedAt: iso(-2 * 60_000),
})

// Two sessions a ticket's work started under its trigger's standing access:
// one whose ticket this reader can open, and one whose project they cannot read.
const projectId = '77777777-7777-4777-8777-777777777777'
const taskId = '88888888-8888-4888-8888-888888888888'
const ticketSessions = [
  {
    sessionId: '99999999-9999-4999-8999-999999999994', ownerKey: ownerKey('d'), title: 'Fix the invoice rounding',
    status: 'working', agent: 'claude', root: 'billing', updatedAt: iso(-2 * 60_000),
  },
  {
    sessionId: '99999999-9999-4999-8999-999999999995', ownerKey: ownerKey('f'), title: 'Update the release checklist',
    status: 'waiting_for_input', agent: 'claude', root: 'nessie', updatedAt: iso(-12 * 60_000),
  },
]
const [invoice, checklist] = ticketSessions
const ticketTitle = 'NES-42 Fix the invoice rounding'
const ticketWork = {
  [invoice.sessionId]: { authorName: 'Ondrej', ticket: { taskId, projectId, title: ticketTitle } },
  [checklist.sessionId]: { authorName: 'Ondrej', ticket: null },
}
const ticketAccess = ExecutorAccessViewResponseSchema.parse({
  ...access, localMcp: [{ ...access.localMcp[0], codingSessions: ticketSessions }],
})

const output = resolve(process.env.NESSIE_FORMS_ARTIFACTS_DIR ?? resolve(REPO_ROOT, 'e2e/screenshots/executor-coding-sessions'))
const captureBaseline = process.argv.includes('--before')

/**
 * One browser context whose API is this closure. `canClose` and the names are
 * the only things the pairing owner's answer and another administrator's
 * differ in; a Close marks its row closing, and `dropClosing()` is the
 * machine's next report arriving without it.
 */
const openContext = async (browser, {
  accessView = access, canClose, names, refuse = [], sessions = reported, ticketWork: ticketOf = {},
  width, viewSession = pricing,
}) => {
  const state = {
    closing: new Set(), dropped: new Set(), posted: [], reads: 0, viewers: [],
    screen: 'Claude is working', revoked: false,
  }
  const unexpected = []
  const context = await browser.newContext({ hasTouch: width < 768, viewport: { width, height: 900 } })
  await context.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname
    const method = route.request().method()
    const respond = (data, status = 200) => route.fulfill({ status, json: { data } })
    const sessionBase = `/api/v1/executors/${executorId}/coding-sessions/${viewSession.sessionId}`
    if (path === sessionBase + '/view') {
      if (state.revoked) return respond(null, 404)
      const session = { ...viewSession }
      delete session.ownerKey
      return respond({
        canShare: canClose && viewSession.origin !== 'external', online: true, session,
        screen: { ansi: viewSession.origin === 'external' ? state.screen : '\u001b[32m' + state.screen + '\u001b[0m\r\n> ',
          cols: 120, rows: 36,
          capturedAt: iso(0), kind: viewSession.origin === 'external' ? 'activity' : 'terminal' },
      })
    }
    if (path === sessionBase + '/shares') {
      if (method === 'POST') state.viewers.push({
        userId: ownerId, email: route.request().postDataJSON().email, displayName: 'A colleague',
      })
      return respond(method === 'GET' ? state.viewers : { success: true })
    }
    if (path === sessionBase + '/shares/' + ownerId && method === 'DELETE') {
      state.viewers = []
      return respond({ success: true })
    }
    if (path === '/api/v1/executors/executor-sessions') {
      const limit = Number(url.searchParams.get('limit') ?? 25)
      const cursor = Number(url.searchParams.get('cursor') ?? 0)
      const offset = url.searchParams.get('direction') === 'backward' ? Math.max(0, cursor - limit) : cursor
      const data = sessions.slice(offset, offset + limit).map((entry) => {
        const session = { ...entry }
        delete session.ownerKey
        return { ...session, executorId, executorLabel: 'Workstation', shared: !canClose }
      })
      return route.fulfill({ json: { data, meta: { total: sessions.length,
        hasMore: offset + limit < sessions.length,
        nextCursor: offset + limit < sessions.length ? String(offset + limit) : null,
        prevCursor: offset > 0 ? String(offset) : null,
      } } })
    }
    if (path === '/api/v1/executors') return respond([{ ...executor, viewerAccess: { kind: 'owner' } }])
    if (path === `/api/v1/executors/${executorId}/access`) return respond(accessView)
    if (path === `/api/v1/executors/${executorId}/coding-sessions` && method === 'GET') {
      state.reads += 1
      return respond(ExecutorCodingSessionListResponseSchema.parse({
        canClose,
        sessions: sessions.filter((session) => !state.dropped.has(session.sessionId)).map((session) => ({
          ...session, closing: state.closing.has(session.sessionId), ownerAgentName: names[session.sessionId] ?? null,
          ...(ticketOf[session.sessionId] ? { ticketWork: ticketOf[session.sessionId] } : {}),
        })),
      }))
    }
    if (path === `/api/v1/executors/${executorId}/coding-sessions/close` && method === 'POST') {
      const body = ExecutorCodingSessionCloseBodySchema.parse(route.request().postDataJSON())
      state.posted.push(body)
      if (refuse.includes(body.sessionId)) {
        state.dropped.add(body.sessionId)
        return route.fulfill({ status: 404, json: { error: {
          code: 'EXECUTOR_CODING_SESSION_NOT_FOUND', message: 'That coding session is no longer open on this machine.',
        } } })
      }
      state.closing.add(body.sessionId)
      return respond({ closing: true, sessionId: body.sessionId }, 202)
    }
    if (path === '/api/v1/inference/local/hosts') return respond({ hosts: [] })
    // The rest of the computer's page, read beside its sessions: nothing of note here.
    if (decodeURIComponent(path) === `/api/v1/identity/accounts/computer:${executorId}/agents`) {
      return respond({ agents: [], canManage: true, manageReason: null, rule: 'listed',
        subjectId: `computer:${executorId}`, toolsLabel: null })
    }
    if (path === `/api/v1/executors/${executorId}/leases`) return respond([])
    if (path === '/api/v1/executors/executor-workspace-reviews/mine') return respond([])
    if (path === '/api/v1/identity/users' || path === '/api/v1/agents') return respond([])
    unexpected.push(`${method} ${path}`)
    return route.fulfill({ status: 500, json: { error: { code: 'UNEXPECTED', message: path } } })
  })
  const page = await context.newPage()
  await page.clock.setFixedTime(new Date(now))
  const errors = []
  page.on('pageerror', (error) => { errors.push(error.message); console.error(error.message) })
  const dropClosing = () => { for (const id of state.closing) state.dropped.add(id) }
  return { context, dropClosing, errors, page, state, unexpected }
}

const open = async (page) => {
  await page.goto(`${ADMIN_URL}/e2e/executor-coding-sessions/index.html`)
  await page.getByRole('heading', { name: 'Workstation', exact: true }).waitFor()
  const list = page.locator('main')
  await list.getByRole('heading', { name: 'Running now' }).waitFor()
  return list
}

const rowOf = (list, session) => list.getByRole('listitem').filter({ hasText: session.title })
const running = (list) => list.getByRole('list', { name: 'Sessions running now' })
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

const ownerNames = { [pricing.sessionId]: 'CTO', [benchmarks.sessionId]: 'Researcher' }

if (captureBaseline) {
  const baselineAdmin = await fetch(ADMIN_URL)
  assert.ok(baselineAdmin.ok, '--before requires the base checkout admin to be running')
} else await assertFreshServersAvailable()
const admin = captureBaseline ? null : await startAdmin()
const browser = await launchBrowser()
try {
  const served = await fetch(ADMIN_URL).then((r) => r.text())
  if (process.env.NAV_E2E_ADMIN_MODE !== 'preview') assert.ok(served.includes('@vite/client'))
  await mkdir(output, { recursive: true })

  // The pairing owner, on a desktop.
  const owner = await openContext(browser, { canClose: true, names: ownerNames, width: 1280 })
  const list = await open(owner.page)
  await rowOf(list, pricing).getByText('active 1 minute ago', { exact: false }).waitFor()
  assert.equal(await running(list).getByRole('listitem').count(), 2, 'working and waiting are running now')
  assert.match(await rowOf(list, pricing).innerText(),
    /Fix the pricing page\s*Working\s*CTO · Claude Code · active 1 minute ago/)
  assert.match(await rowOf(list, benchmarks).innerText(), /Waiting for the agent[\s\S]*Researcher · Claude Code/)
  // A categorical reason reads as words, never as its name, and an unseen agent is not named.
  assert.match(await rowOf(list, billing).innerText(),
    /Finished\s*Codex · active 3 hours ago · the computer lost track of it/)
  assert.equal(await list.getByRole('button', { name: /^Close / }).count(), 3, 'the pairing owner may close each one')
  assert.equal(await owner.page.getByText('Only the person who connected', { exact: false }).count(), 0)
  await owner.page.screenshot({ animations: 'disabled', fullPage: true, path: resolve(output, 'owner-list-1280.png') })

  await list.getByRole('button', { name: `Watch ${pricing.title}` }).click()
  await owner.page.getByTestId('executor-terminal-screen').waitFor()
  await owner.page.getByText('Claude is working', { exact: false }).first().waitFor()
  owner.state.screen = 'Claude finished the check'
  await owner.page.getByText('Claude finished the check', { exact: false }).first().waitFor()
  await owner.page.screenshot({ animations: 'disabled', fullPage: true, path: resolve(output, 'terminal-1280.png') })
  await owner.page.getByRole('button', { name: 'Share session', exact: true }).click()
  await owner.page.getByRole('button', { name: 'Add viewer', exact: true }).click()
  if (!captureBaseline) {
    await owner.page.getByText('Required', { exact: true }).waitFor()
    const email = owner.page.getByLabel('User’s email')
    assert.equal(await email.getAttribute('aria-invalid'), 'true')
    assert.equal(await owner.page.getByRole('alert').getAttribute('id'), await email.getAttribute('aria-describedby'))
  }
  await owner.page.screenshot({ animations: 'disabled', fullPage: true,
    path: resolve(output, `session-sharing-validation-${captureBaseline ? 'before' : 'after'}-1280.png`) })
  await owner.page.getByLabel('User’s email').fill('colleague@example.test')
  await owner.page.getByRole('button', { name: 'Add viewer' }).click()
  await owner.page.getByText('colleague@example.test', { exact: true }).waitFor()
  await owner.page.screenshot({ animations: 'disabled', fullPage: true, path: resolve(output, 'session-sharing.png') })
  await owner.page.getByRole('button', { name: 'Remove', exact: true }).click()
  await owner.page.getByText('Only you can view this session.', { exact: true }).waitFor()
  await owner.page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
  await open(owner.page)

  // The same shared form at phone width.
  const sharingPhone = await openContext(browser, { canClose: true, names: ownerNames, width: 390 })
  const phoneList = await open(sharingPhone.page)
  await phoneList.getByRole('button', { name: `Watch ${pricing.title}` }).click()
  await sharingPhone.page.getByRole('button', { name: 'Share session', exact: true }).click()
  await sharingPhone.page.getByRole('button', { name: 'Add viewer', exact: true }).click()
  if (!captureBaseline) {
    await sharingPhone.page.getByText('Required', { exact: true }).waitFor()
    const email = sharingPhone.page.getByLabel('User’s email')
    assert.equal(await email.getAttribute('aria-invalid'), 'true')
    assert.equal(await sharingPhone.page.getByRole('alert').getAttribute('id'), await email.getAttribute('aria-describedby'))
  }
  await sharingPhone.page.screenshot({ animations: 'disabled', fullPage: true,
    path: resolve(output, `session-sharing-validation-${captureBaseline ? 'before' : 'after'}-390.png`) })
  await sharingPhone.context.close()

  await list.getByRole('button', { name: `Close ${pricing.title}` }).click()
  await rowOf(running(list), pricing).getByText('Closing…').waitFor()
  assert.deepEqual(owner.state.posted, [{ ownerKey: pricing.ownerKey, sessionId: pricing.sessionId }],
    'Close posts that row’s owner key and session, and nothing else')
  assert.equal(await rowOf(list, pricing).getByRole('button', { name: /^Close / }).count(), 0, 'a closing row has no Close')
  assert.equal(await list.getByRole('button', { name: /^Close / }).count(), 2, 'the other rows keep theirs')
  await owner.page.screenshot({ animations: 'disabled', fullPage: true, path: resolve(output, 'owner-closing-1280.png') })

  // The machine's next report no longer carries it: the list is read again
  // while a Close waits, and the row leaves Running now without anyone reloading.
  const readsBefore = owner.state.reads
  const refreshed = owner.page.waitForResponse((response) =>
    response.url().endsWith(`/api/v1/executors/${executorId}/coding-sessions`)
      && response.request().method() === 'GET', { timeout: 30_000 })
  owner.dropClosing()
  await refreshed
  await rowOf(running(list), pricing).waitFor({ state: 'detached', timeout: 30_000 })
  assert.ok(owner.state.reads > readsBefore)
  assert.equal(await running(list).getByRole('listitem').count(), 1)
  await owner.page.screenshot({ animations: 'disabled', fullPage: true, path: resolve(output, 'owner-closed-1280.png') })
  assert.deepEqual(owner.errors, [])
  assert.deepEqual(owner.unexpected, [])
  await owner.context.close()

  // Another administrator of the same machine: the list, no Close, and why.
  const coadmin = await openContext(browser, {
    canClose: false, names: { [benchmarks.sessionId]: 'Researcher' }, width: 1280,
  })
  const theirs = await open(coadmin.page)
  await rowOf(theirs, pricing).waitFor()
  assert.equal(await coadmin.page.getByRole('button', { name: /^Close / }).count(), 0, 'no Close for anyone else')
  await coadmin.page.getByText(
    'Only the person who connected Workstation can close its sessions; they run as that person.',
  ).waitFor()
  assert.doesNotMatch(await rowOf(theirs, pricing).innerText(), /CTO/, 'an agent this reader cannot see is not named')
  await coadmin.page.screenshot({ animations: 'disabled', fullPage: true, path: resolve(output, 'administrator-1280.png') })
  assert.deepEqual(coadmin.errors, [])
  assert.deepEqual(coadmin.unexpected, [])
  await coadmin.context.close()

  // The pairing owner, on a phone.
  const phone = await openContext(browser, {
    canClose: true, names: ownerNames, refuse: [billing.sessionId], width: 390,
  })
  const small = await open(phone.page)
  await rowOf(small, pricing).waitFor()
  for (const session of reported) {
    const box = await small.getByRole('button', { name: `Close ${session.title}` }).boundingBox()
    assert.ok(box && box.x >= 0 && box.x + box.width <= 390, `Close for "${session.title}" is on screen`)
  }
  assert.ok(await noOverflow(phone.page), 'No page overflow')
  await phone.page.screenshot({ animations: 'disabled', fullPage: true, path: resolve(output, 'owner-list-390.png') })
  await small.getByRole('button', { name: `Close ${benchmarks.title}` }).click()
  await rowOf(small, benchmarks).getByText('Closing…').waitFor()
  // A session the machine already dropped: the refusal is said, and the list re-read loses its Close.
  await small.getByRole('button', { name: `Close ${billing.title}` }).click()
  await phone.page.getByText('That session could not be closed. Try again.').waitFor()
  await small.getByRole('button', { name: `Close ${billing.title}` }).waitFor({ state: 'detached' })
  assert.deepEqual(phone.state.posted.map((body) => body.sessionId), [benchmarks.sessionId, billing.sessionId])
  assert.ok(await noOverflow(phone.page), 'No page overflow')
  await phone.page.screenshot({ animations: 'disabled', fullPage: true, path: resolve(output, 'owner-closing-390.png') })
  assert.deepEqual(phone.errors, [])
  assert.deepEqual(phone.unexpected, [])
  await phone.context.close()

  // A daemon that has not asked its bridge yet: that says nothing about what
  // is open, so the page says so and never reads the coding-session list.
  const unasked = await openContext(browser, {
    accessView: ExecutorAccessViewResponseSchema.parse({
      ...access,
      localMcp: [{ available: true, observedAt: iso(-60_000), server: 'coding-sessions', toolCount: 8 }],
    }),
    canClose: true, names: ownerNames, sessions: [], width: 1280,
  })
  await unasked.page.goto(`${ADMIN_URL}/e2e/executor-coding-sessions/index.html`)
  await unasked.page.getByText('The computer has not said yet which coding sessions are open on it.').waitFor()
  assert.equal(unasked.state.reads, 0, 'nothing to list, nothing asked')
  await unasked.page.screenshot({ animations: 'disabled', fullPage: true, path: resolve(output, 'not-asked-1280.png') })
  assert.deepEqual(unasked.errors, [])
  assert.deepEqual(unasked.unexpected, [])
  await unasked.context.close()

  // A ticket's own sessions: the ticket linked where this reader can open it,
  // whose standing access the work runs under, and the same Close as any other.
  for (const width of [1280, 390]) {
    const tickets = await openContext(browser, {
      accessView: ticketAccess, canClose: true, names: { [invoice.sessionId]: 'CTO', [checklist.sessionId]: 'CTO' },
      sessions: ticketSessions, ticketWork, width,
    })
    const listed = await open(tickets.page)
    const linked = rowOf(listed, invoice)
    await linked.waitFor()
    assert.match(await linked.innerText(), /Fix the invoice rounding\s*Working\s*CTO · Claude Code/)
    const link = linked.getByRole('link', { name: ticketTitle })
    assert.equal(await link.getAttribute('href'), `#/projects/${projectId}/board?task=${taskId}`,
      'the ticket opens on its own board')
    assert.match(await linked.innerText(),
      /NES-42 Fix the invoice rounding · ticket work under Ondrej’s standing access/)
    const unlinked = rowOf(listed, checklist)
    assert.match(await unlinked.innerText(), /A ticket’s work under Ondrej’s standing access/)
    assert.equal(await unlinked.getByRole('link').count(), 0, 'a ticket this reader cannot open is not linked')
    assert.equal(await unlinked.getByRole('button', { name: `Watch ${checklist.title}` }).count(), 1)
    assert.equal(await listed.getByRole('button', { name: /^Close / }).count(), 2, 'ticket sessions keep their Close')
    const box = await link.boundingBox()
    assert.ok(box && box.x >= 0 && box.x + box.width <= width, 'the ticket link is on screen')
    assert.ok(await noOverflow(tickets.page), 'No page overflow')
    await tickets.page.screenshot({ animations: 'disabled', fullPage: true, path: resolve(output, `ticket-work-${width}.png`) })
    assert.deepEqual(tickets.errors, [])
    assert.deepEqual(tickets.unexpected, [])
    await tickets.context.close()
  }

  const manySessions = Array.from({ length: 203 }, (_, i) => ({ ...pricing,
    sessionId: `dddddddd-dddd-4ddd-8ddd-${String(i + 1).padStart(12, '0')}`, title: `Paged session ${i + 1}`,
  }))
  for (const width of [390, 820, 1280]) {
    const paged = await openContext(browser, { canClose: false, names: {}, width, sessions: manySessions })
    await paged.page.goto(`${ADMIN_URL}/e2e/executor-coding-sessions/index.html?sessions=1`)
    const footer = paged.page.locator('.admin-page-footer')
    await footer.getByLabel('Items per page').selectOption('100')
    await footer.getByText('Page 1 of 3', { exact: true }).waitFor()
    await footer.getByRole('button', { name: 'Next page' }).click()
    await footer.getByText('Page 2 of 3', { exact: true }).waitFor()
    await footer.getByRole('button', { name: 'Next page' }).click()
    await paged.page.getByRole('button', { name: 'View Paged session 203', exact: true }).waitFor()
    await footer.getByText('Page 3 of 3', { exact: true }).waitFor()
    await footer.getByRole('button', { name: 'Previous page' }).click()
    await paged.page.getByRole('button', { name: 'View Paged session 101', exact: true }).waitFor()
    await footer.getByText('Page 2 of 3', { exact: true }).waitFor()
    assert.ok(await noOverflow(paged.page))
    await paged.page.screenshot({ animations: 'disabled', fullPage: true,
      path: resolve(output, `paged-sessions-${width}.png`) })
    assert.deepEqual(paged.unexpected, [])
    assert.deepEqual(paged.errors, [])
    await paged.context.close()
  }

  // A shared recipient reaches the same viewer without any machine-management reads.
  const recipient = await openContext(browser, { canClose: false, names: {}, width: 390 })
  await recipient.page.goto(`${ADMIN_URL}/e2e/executor-coding-sessions/index.html?sessions=1`)
  await recipient.page.getByRole('button', { name: `View ${pricing.title}`, exact: true }).click()
  await recipient.page.getByTestId('executor-terminal-screen').waitFor()
  assert.equal(await recipient.page.getByRole('button', { name: 'Share session', exact: true }).count(), 0)
  assert.equal(recipient.state.reads, 0, 'a shared recipient never reads the machine session roster')
  assert.ok(await noOverflow(recipient.page), 'the terminal scrolls internally on a phone')
  await recipient.page.screenshot({ fullPage: true, path: resolve(output, 'shared-terminal-390.png') })
  recipient.state.revoked = true
  await recipient.page.getByText('This session is unavailable or you no longer have permission to view it.',
    { exact: false }).waitFor()
  assert.equal(await recipient.page.getByTestId('executor-terminal-screen').count(), 0, 'revocation hides cached output')
  assert.deepEqual(recipient.errors, [])
  assert.deepEqual(recipient.unexpected, [])
  await recipient.context.close()

  for (const width of [1280, 390]) {
    const existing = { ...pricing, sessionId: '99999999-9999-5999-a999-999999999999',
      ownerKey: EXISTING_CODING_SESSION_OWNER_KEY, origin: 'external', agent: 'codex', root: 'existing',
      status: 'unknown', title: 'Existing Codex conversation' }
    const native = await openContext(browser, { canClose: true, names: {}, width,
      sessions: [existing], viewSession: existing })
    native.state.screen = 'Existing Codex conversation\r\nProvider: Codex\r\nState: Live state unknown\r\n'
      + 'Available input: Queue native input\r\nThe original client decides when to consume input.\r\n'
      + 'Last input: queued natively\r\nAsk your Nessie agent to send input or inspect recent messages.'
    const nativeList = await open(native.page)
    await rowOf(nativeList, existing).waitFor()
    // A saved native conversation is history, not something running: Earlier, labelled Saved.
    assert.match(await rowOf(nativeList, existing).innerText(), /Saved[\s\S]*Codex · started outside Nessie/u)
    assert.equal(await rowOf(running(nativeList), existing).count(), 0)
    await nativeList.getByText('Nothing is running on Workstation right now.').waitFor()
    await native.page.screenshot({ fullPage: true, path: resolve(output, `saved-session-list-${width}.png`) })
    assert.equal(await nativeList.getByRole('button', { name: /^Close /u }).count(), 0)
    await nativeList.getByRole('button', { name: `Watch ${existing.title}` }).click()
    await native.page.getByText('Existing native session · Ask your Nessie agent to inspect it or send input').waitFor()
    assert.equal(await native.page.getByRole('button', { name: 'Share session', exact: true }).count(), 0)
    await native.page.reload()
    await native.page.getByRole('heading', { name: existing.title }).waitFor()
    await native.page.getByRole('region', { name: 'Native session overview' }).waitFor()
    assert.match(await native.page.getByTestId('executor-terminal-screen').innerText(), /Available input: Queue native input/u)
    assert.equal(await noOverflow(native.page), true)
    await native.page.screenshot({ fullPage: true, path: resolve(output, `existing-session-${width}.png`) })
    await native.page.goBack()
    await native.page.getByRole('heading', { name: 'Workstation', exact: true }).waitFor()
    await native.page.goForward()
    await native.page.getByRole('heading', { name: existing.title }).waitFor()
    await native.page.getByRole('button', { name: /^(?:Sessions|Back|Back to Sessions)$/ }).click()
    await native.page.getByRole('heading', { name: 'Sessions', exact: true }).waitFor()
    assert.deepEqual(native.errors, [])
    assert.deepEqual(native.unexpected, [])
    await native.context.close()
  }
  console.log(`Executor coding sessions flows passed; screenshots: ${output}`)
} finally { await browser.close(); await stopProcess(admin) }
