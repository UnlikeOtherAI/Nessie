import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { EXISTING_CODING_SESSION_OWNER_KEY } from '@nessie/schemas'

import {
  executorId, openContext, projectId, reported, taskId, ticketAccess, ticketSessions, ticketTitle, ticketWork, uncheckedAccess,
} from './answers.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * The coding sessions open on a machine, as the people who manage it see
 * them (docs/executor-protocol/host-coding-sessions.md → "The executor page"):
 *
 * 1. The shared catalog lists each program's sessions with ownership,
 *    status and any human-readable reason supplied by the computer.
 * 2. The person who paired the machine has Close on every row. Close posts
 *    exactly `{ownerKey, sessionId}` for that row, the row reads "Closing…"
 *    and loses its Close, and it goes once a later answer — the machine's
 *    next report — no longer carries it.
 * 3. Another administrator sees shared sessions without Close.
 * 4. On a phone every row and its Close fit the width; a Close the API
 *    refuses because the session already left the report says so, and the
 *    list is read again.
 * 5. An unchecked bridge never requests the management report or offers Close.
 * 6. A ticket's own session links its ticket and says whose standing access
 *    it runs under; one whose ticket this reader cannot open says only that a
 *    ticket's work runs there, with no link. Close is the same on both.
 *
 * Every API answer is the runner's, so this pins what is drawn for each
 * answer; which answer a person gets is `api/test/executor-coding-session-routes.test.ts`.
 */

const output = resolve(process.env.NESSIE_FORMS_ARTIFACTS_DIR ?? resolve(REPO_ROOT, 'e2e/screenshots/executor-coding-sessions'))
const captureBaseline = process.argv.includes('--before')

const open = async (page) => {
  await page.goto(`${ADMIN_URL}/e2e/executor-coding-sessions/index.html`)
  const title = page.getByRole('heading', { name: 'Workstation', exact: true, level: 1 })
  try {
    await title.waitFor()
  } catch (error) {
    const header = await page.locator('main h1').evaluateAll(nodes => nodes.map(node => ({
      text: node.textContent, width: node.clientWidth, height: node.clientHeight,
    })))
    throw new Error(`Workstation heading missing at ${page.viewportSize()?.width}px: ${JSON.stringify(header)}`, { cause: error })
  }
  const list = page.locator(`[data-session-catalog="${executorId}"]`)
  await list.getByRole('table', { name: /^(Claude|Codex) sessions$/ }).first().waitFor()
  return list
}

const viewButton = (list, session) => list.getByRole('button', { name: `View ${session.title}`, exact: true })
const rowOf = (list, session) => list.locator('tr').filter({ has: viewButton(list.page(), session) })
const openSharing = async page => {
  await page.getByTestId('executor-terminal-screen').waitFor()
  const share = page.getByRole('button', { name: 'Share', exact: true })
  if (await share.isVisible()) await share.click()
  else {
    await page.getByRole('button', { name: 'More page actions', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Share', exact: true }).click()
  }
  await page.getByRole('dialog', { name: 'Share session' }).waitFor()
}
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

const [pricing, benchmarks, billing] = reported
const [invoice, checklist] = ticketSessions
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
  await list.getByRole('button', { name: `Close ${pricing.title}` }).waitFor()
  assert.equal(await list.getByRole('table', { name: 'Claude sessions' }).getByRole('button', { name: /^View / }).count(), 2)
  assert.match(await rowOf(list, pricing).innerText(), /Claude · Yours[\s\S]*Working/)
  assert.match(await rowOf(list, benchmarks).innerText(), /Claude · Yours[\s\S]*Waiting for input/)
  assert.match(await rowOf(list, billing).innerText(), /Codex · Yours[\s\S]*Interrupted[\s\S]*the computer lost track of it/)
  assert.equal(await list.getByRole('button', { name: /^Close / }).count(), 3, 'the pairing owner may close each one')
  assert.equal(await owner.page.getByText('Only the person who connected', { exact: false }).count(), 0)
  await owner.page.screenshot({ animations: 'disabled', fullPage: true, path: resolve(output, 'owner-list-1280.png') })

  await viewButton(list, pricing).click()
  await owner.page.getByTestId('executor-terminal-screen').waitFor()
  await owner.page.getByTestId('executor-terminal-screen').getByText('Claude is working', { exact: false }).first().waitFor()
  owner.state.screen = 'Claude finished the check'
  await owner.page.getByTestId('executor-terminal-screen').getByText('Claude finished the check', { exact: false }).first().waitFor()
  await owner.page.screenshot({ animations: 'disabled', fullPage: true, path: resolve(output, 'terminal-1280.png') })
  await openSharing(owner.page)
  await owner.page.getByRole('button', { name: 'Add viewer', exact: true }).click()
  if (!captureBaseline) {
    await owner.page.getByText('Required', { exact: true }).waitFor()
    const email = owner.page.getByLabel('User’s email')
    assert.equal(await email.getAttribute('aria-invalid'), 'true')
    assert.equal(await owner.page.getByRole('dialog').getByRole('alert').getAttribute('id'), await email.getAttribute('aria-describedby'))
  }
  await owner.page.screenshot({ animations: 'disabled', fullPage: true,
    path: resolve(output, `session-sharing-validation-${captureBaseline ? 'before' : 'after'}-1280.png`) })
  await owner.page.getByLabel('User’s email').fill('colleague@example.test')
  await owner.page.getByRole('button', { name: 'Add viewer' }).click()
  await owner.page.getByText('colleague@example.test', { exact: true }).waitFor()
  await owner.page.screenshot({ animations: 'disabled', fullPage: true, path: resolve(output, 'session-sharing.png') })
  await owner.page.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true }).click()
  await owner.page.getByText('Only you can view this session.', { exact: true }).waitFor()
  await owner.page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
  if (!captureBaseline) {
    // Management access and a readable session have separate lifetimes.
    await owner.page.getByRole('dialog').waitFor({ state: 'hidden' })
    const close = owner.page.getByRole('button', { name: 'Close', exact: true })
    await close.waitFor()
    const refreshAccess = async denied => {
      owner.state.accessDenied = denied
      const response = owner.page.waitForResponse(reply => reply.url().endsWith(`/${executorId}/access`))
      await owner.page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
      assert.equal((await response).status(), denied ? 403 : 200)
    }
    await refreshAccess(true)
    await close.waitFor({ state: 'detached' })
    await owner.page.getByTestId('executor-terminal-screen').waitFor()
    await refreshAccess(false)
    await close.waitFor()
    assert.deepEqual(owner.state.posted, [])
  }
  await owner.page.goBack()
  await viewButton(list, pricing).waitFor()

  // The same shared form at phone width.
  const sharingPhone = await openContext(browser, { canClose: true, names: ownerNames, width: 390 })
  const phoneList = await open(sharingPhone.page)
  await viewButton(phoneList, pricing).click()
  await openSharing(sharingPhone.page)
  await sharingPhone.page.getByRole('button', { name: 'Add viewer', exact: true }).click()
  if (!captureBaseline) {
    await sharingPhone.page.getByText('Required', { exact: true }).waitFor()
    const email = sharingPhone.page.getByLabel('User’s email')
    assert.equal(await email.getAttribute('aria-invalid'), 'true')
    assert.equal(await sharingPhone.page.getByRole('dialog').getByRole('alert').getAttribute('id'), await email.getAttribute('aria-describedby'))
  }
  await sharingPhone.page.screenshot({ animations: 'disabled', fullPage: true,
    path: resolve(output, `session-sharing-validation-${captureBaseline ? 'before' : 'after'}-390.png`) })
  assert.deepEqual(sharingPhone.errors, [])
  assert.deepEqual(sharingPhone.unexpected, [])
  await sharingPhone.context.close()

  await list.getByRole('button', { name: `Close ${pricing.title}` }).click()
  await rowOf(list, pricing).getByText('Closing…').waitFor()
  assert.deepEqual(owner.state.posted, [{ ownerKey: pricing.ownerKey, sessionId: pricing.sessionId }],
    'Close posts that row’s owner key and session, and nothing else')
  assert.equal(await rowOf(list, pricing).getByRole('button', { name: /^Close / }).count(), 0, 'a closing row has no Close')
  assert.equal(await list.getByRole('button', { name: /^Close / }).count(), 2, 'the other rows keep theirs')
  await owner.page.screenshot({ animations: 'disabled', fullPage: true, path: resolve(output, 'owner-closing-1280.png') })

  // The machine's next report no longer carries it: the list is read again
  // while a Close waits, and the source catalog drops that row without a reload.
  const readsBefore = owner.state.reads
  const refreshed = owner.page.waitForResponse((response) =>
    response.url().endsWith(`/api/v1/executors/${executorId}/coding-sessions`)
      && response.request().method() === 'GET', { timeout: 30_000 })
  owner.dropClosing()
  await refreshed
  await rowOf(list, pricing).waitFor({ state: 'detached', timeout: 30_000 })
  assert.ok(owner.state.reads > readsBefore)
  assert.equal(await list.getByRole('button', { name: /^View / }).count(), 2)
  await owner.page.screenshot({ animations: 'disabled', fullPage: true, path: resolve(output, 'owner-closed-1280.png') })
  assert.deepEqual(owner.errors, [])
  assert.deepEqual(owner.unexpected, [])
  await owner.context.close()

  // Another administrator of the same machine: shared sessions, no Close.
  const coadmin = await openContext(browser, {
    canClose: false, names: { [benchmarks.sessionId]: 'Researcher' }, width: 1280,
  })
  const report = coadmin.page.waitForResponse(response => response.url().endsWith(`/${executorId}/coding-sessions`))
  const theirs = await open(coadmin.page)
  await report
  await rowOf(theirs, pricing).waitFor()
  assert.equal(await coadmin.page.getByRole('button', { name: /^Close / }).count(), 0, 'no Close for anyone else')
  assert.match(await rowOf(theirs, pricing).innerText(), /Claude · Shared with you[\s\S]*Working/)
  assert.ok(coadmin.state.reads > 0, 'the administrator received the report without close authority')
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

  // A catalog row can be visible before the bridge supplies a management report.
  // Its presence alone must never entitle the reader to Close.
  const unasked = await openContext(browser, {
    accessView: uncheckedAccess,
    canClose: true, names: ownerNames, width: 1280,
  })
  const unchecked = await open(unasked.page)
  await viewButton(unchecked, pricing).waitFor()
  assert.equal(await unchecked.getByRole('button', { name: /^Close / }).count(), 0)
  assert.equal(unasked.state.reads, 0, 'no management read until the bridge has reported')
  await unasked.page.screenshot({ animations: 'disabled', fullPage: true, path: resolve(output, 'not-asked-1280.png') })
  if (!captureBaseline) {
    await viewButton(unchecked, pricing).click()
    const screen = unasked.page.getByTestId('executor-terminal-screen')
    await screen.waitFor()
    unasked.state.screen = 'Still watching without a management report'
    await screen.getByText(unasked.state.screen, { exact: false }).first().waitFor()
    assert.equal(await unasked.page.getByRole('button', { name: 'Close', exact: true }).count(), 0)
    assert.equal(unasked.state.reads, 0, 'opening an unchecked session does not request a management report')
    assert.deepEqual(unasked.state.posted, [])
  }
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
    await listed.getByRole('button', { name: `Close ${invoice.title}` }).waitFor()
    assert.match(await linked.innerText(), /Fix the invoice rounding[\s\S]*Claude · Yours[\s\S]*Working/)
    const link = linked.getByRole('link', { name: ticketTitle })
    assert.equal(await link.getAttribute('href'), `#/projects/${projectId}/board?task=${taskId}`,
      'the ticket opens on its own board')
    assert.match(await linked.innerText(),
      /NES-42 Fix the invoice rounding\s*· ticket work under Ondrej’s standing access/)
    const unlinked = rowOf(listed, checklist)
    assert.match(await unlinked.innerText(), /A ticket’s work under Ondrej’s standing access/)
    assert.equal(await unlinked.getByRole('link').count(), 0, 'a ticket this reader cannot open is not linked')
    assert.equal(await viewButton(unlinked, checklist).count(), 1)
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
    const paged = await openContext(browser, { canClose: false, names: {}, width, sessions: manySessions, overview: true })
    await paged.page.goto(`${ADMIN_URL}/e2e/executor-coding-sessions/index.html?sessions=1`)
    const catalog = paged.page.locator('[data-session-catalog="all"]')
    const more = catalog.getByRole('button', { name: 'Load more sessions' })
    await viewButton(catalog, manySessions[99]).waitFor()
    assert.equal(await viewButton(catalog, manySessions[100]).count(), 0)
    await more.click()
    await viewButton(catalog, manySessions[199]).waitFor()
    await more.click()
    await viewButton(catalog, manySessions[202]).waitFor()
    assert.equal(await more.count(), 0)
    assert.equal(await catalog.getByRole('button', { name: /^View Paged session / }).count(), 203)
    assert.deepEqual(paged.state.cursors.slice(0, 2), [['claude', '100'], ['claude', '200']])
    assert.equal(paged.state.reads, 0, 'the overview never requests machine management data')
    assert.ok(await noOverflow(paged.page))
    await paged.page.screenshot({ animations: 'disabled', fullPage: true,
      path: resolve(output, `paged-sessions-${width}.png`) })
    assert.deepEqual(paged.unexpected, [])
    assert.deepEqual(paged.errors, [])
    await paged.context.close()
  }

  // A shared recipient reaches the same viewer without any machine-management reads.
  const recipient = await openContext(browser, { canClose: false, names: {}, width: 390, overview: true })
  await recipient.page.goto(`${ADMIN_URL}/e2e/executor-coding-sessions/index.html?sessions=1`)
  await recipient.page.getByRole('button', { name: `View ${pricing.title}`, exact: true }).click()
  await recipient.page.getByTestId('executor-terminal-screen').waitFor()
  assert.equal(await recipient.page.getByRole('button', { name: 'Share', exact: true }).count(), 0)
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
    assert.match(await rowOf(nativeList, existing).innerText(), /Codex · Yours[\s\S]*State unknown/u)
    await native.page.screenshot({ fullPage: true, path: resolve(output, `saved-session-list-${width}.png`) })
    assert.equal(await nativeList.getByRole('button', { name: /^Close /u }).count(), 0)
    await viewButton(nativeList, existing).click()
    await native.page.getByText('started outside Nessie', { exact: false }).waitFor()
    assert.ok(native.page.url().endsWith(`/sessions/${existing.sessionId}?source=codex`))
    assert.equal(await native.page.getByRole('button', { name: 'Share', exact: true }).count(), 0)
    assert.equal(await native.page.getByRole('button', { name: 'Close', exact: true }).count(), 0)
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
    await native.page.getByRole('button', { name: /^(?:Sessions|Back|Back to sessions|Back to Workstation)$/i }).click()
    await native.page.getByRole('heading', { name: /^(?:Workstation|Sessions)$/ }).waitFor()
    await viewButton(native.page, existing).waitFor()
    assert.deepEqual(native.errors, [])
    assert.deepEqual(native.unexpected, [])
    await native.context.close()
  }
  console.log(`Executor coding sessions flows passed; screenshots: ${output}`)
} finally { await browser.close(); await stopProcess(admin) }
