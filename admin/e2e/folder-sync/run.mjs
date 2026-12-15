// The folder-sync journey in Nessie, headless, at 1280 and 390 px
// (docs/standards/folder-sync.md → "Person routes"; T7 of
// docs/plans/2026-11-03-nessie-folder-sync.md). Real API and admin over a
// database of their own; the computer is a private executor row with a
// generated machine key, which signs the daemon's handshake and reports the
// same way Nessie Computer does — no real executor is needed.
//
// Per viewport: the request raises a banner on the computer's Overview and a
// chip in Documents → Allow (after the disclosure) → live → a report brings a
// conflict to decide and notes to read (a closed space, a refused move
// between spaces) and the bell row, with no reload → Open document → Keep mine → a
// stale choice is refused and the screen re-reads → held deletions → Put the
// files back → Pause / Resume → Turn off. The Computers list marks a syncing
// computer. Pictures land in .artifacts/folder-sync/ (never committed).
//
// Run: DATABASE_URL=<a fresh, migrated database> NESSIE_API_PORT=… NESSIE_ADMIN_PORT=…
//   pnpm --filter @nessie/admin test:e2e:folder-sync
// Exit: 0 passed, 1 a step failed, 2 a prerequisite is missing.
import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { PrismaClient } from '@prisma/client'
import { canonicalExecutorPayload, FolderSyncHandshakeRequestSchema, FolderSyncReportRequestSchema } from '@nessie/schemas'

import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, API_URL, REPO_ROOT, databaseUrl } from '../navigation/lib/config.mjs'
import { call, seedKnowledgeNavigation, seedTeam } from '../navigation/lib/seed.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { installLocalAlertFixture } from './local-alert-fixture.mjs'

const OUT = resolve(process.env.FOLDER_SYNC_ARTIFACTS_DIR ?? resolve(REPO_ROOT, '.artifacts', 'folder-sync'))
const BASE_ADMIN_URL = process.env.FOLDER_SYNC_BASE_ADMIN_URL?.replace(/\/$/, '')

if (!databaseUrl()) {
  console.error('folder-sync e2e: set DATABASE_URL to a fresh, migrated database of this run’s own.')
  process.exit(2)
}

const keyPair = () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  return { privateKey, publicKey: publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url') }
}

/**
 * What Nessie Computer sends: a body signed under the `sync` domain. A real
 * daemon heartbeats every 20 s and Nessie fences a computer that went quiet,
 * so each call is preceded by the heartbeat's own effect on the row.
 */
const daemon = (executorId, privateKey, heartbeat) => {
  const signed = (operation, fields) => {
    const payload = { connectionEpoch: '1', executorId, observedAt: new Date().toISOString(), operation, ...fields }
    const signature = sign(null, Buffer.from(canonicalExecutorPayload('nessie.executor.daemon.sync.v1', payload)),
      privateKey).toString('base64url')
    return { ...payload, signature }
  }
  const post = async (path, operation, fields) => {
    await heartbeat()
    const payload = signed(operation, fields)
    const schema = operation === 'report' ? FolderSyncReportRequestSchema : FolderSyncHandshakeRequestSchema
    schema.parse(payload)
    const response = await fetch(`${API_URL}/api/executor-daemon/sync/${path}`, {
      body: JSON.stringify(payload), headers: { 'content-type': 'application/json' }, method: 'POST',
    })
    const text = await response.text()
    if (!response.ok) throw new Error(`daemon ${path} → ${response.status} ${text.slice(0, 300)}`)
    return JSON.parse(text).data
  }
  const counts = (patch = {}) => ({
    entries: 42, pendingUploads: 0, pendingDownloads: 0, openConflicts: 0, waiting: 0, errors: 0, heldDeletes: 0,
    notSynced: 0, ...patch,
  })
  return {
    handshake: () => post('handshake', 'handshake', { requested: { rootLabel: 'Nessie', includeSensitive: true } }),
    report: ({ counts: patch, ...fields }) => post('report', 'report', {
      state: 'syncing', lastReconcileAt: new Date().toISOString(), heldDeletes: null, conflicts: [], resolved: [],
      ...fields, counts: counts(patch),
    }),
  }
}

const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl() } } })
let api
let admin
let browser
let failed = false
try {
  try {
    api = await startApi({ reuseExisting: false, readyTimeoutMs: 600_000 })
    admin = await startAdmin({ reuseExisting: false })
    browser = await launchBrowser()
  } catch (error) {
    console.error(`folder-sync e2e: blocked — ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 2
    throw error
  }
  const seed = await seedTeam(api)
  const me = await call('/api/auth/me', { token: seed.token })
  const ownerId = me.user.id
  const organizationId = me.context.organizationId
  const teamId = me.context.teamId
  const [myDocs] = await seedKnowledgeNavigation(seed.token, seed.project.id)
  await mkdir(OUT, { recursive: true })

  /** A private computer of the owner's, in their selected team, with its own machine key. */
  const computer = async (label) => {
    const id = randomUUID()
    const keys = keyPair()
    await prisma.executor.create({ data: {
      id, organizationId, pairingOwnerUserId: ownerId, pairingTeamId: teamId, label, scopeKind: 'private',
      status: 'online', lastSeenAt: new Date(), activeConnectionEpoch: 1n, machinePublicKey: keys.publicKey,
      privateAssignments: { create: [{ principalKind: 'user', role: 'admin', userId: ownerId }] },
    } })
    const heartbeat = () => prisma.executor.update({
      where: { id }, data: { lastSeenAt: new Date(), status: 'online', statusDetail: null },
    })
    return { id, label, machine: daemon(id, keys.privateKey, heartbeat) }
  }

  for (const viewport of ['desktop', 'phone']) {
    // The page body scrolls inside its own container, so a full-page picture
    // is taken by growing the viewport to that container's height first.
    const shot = async (page, name, fixed = false) => {
      const size = page.viewportSize()
      const geometry = await page.evaluate(() => {
        const bodies = [...document.querySelectorAll('.admin-page-body')]
        const body = bodies.filter((node) => node.getClientRects().length > 0)
          .sort((a, b) => (b.scrollHeight - b.clientHeight) - (a.scrollHeight - a.clientHeight))[0]
        return body ? { index: bodies.indexOf(body), extra: Math.max(0, body.scrollHeight - body.clientHeight),
          scrollTop: body.scrollTop } : null
      })
      const expanded = !fixed && size && geometry?.extra > 0
      if (expanded) {
        await page.setViewportSize({ width: size.width, height: size.height + geometry.extra })
        await page.evaluate((index) => { document.querySelectorAll('.admin-page-body')[index].scrollTop = 0 }, geometry.index)
      }
      await page.screenshot({ path: resolve(OUT, `${viewport}-${name}.png`), animations: 'disabled' })
      if (expanded) {
        await page.setViewportSize(size)
        await page.evaluate(({ index, scrollTop }) => {
          document.querySelectorAll('.admin-page-body')[index].scrollTop = scrollTop
        }, geometry)
      }
    }
    const pc = await computer(viewport === 'desktop' ? 'Studio PC' : 'Ondrej’s Laptop with a long name')
    await pc.machine.handshake()
    const sharingReady = async (page) => {
      await page.getByRole('button', { name: `Who can use ${pc.label}: Only you`, exact: true }).first().waitFor()
      await page.waitForFunction(() => !document.querySelector('[role="status"][aria-label="Loading access…"]'))
    }
    const context = await openViewportContext(browser, { name: viewport, token: seed.token })
    const { errors, page } = await context.newPage()
    // The actual base UI reads the same isolated fixture API and signed-in owner.
    // Existing pages are captured at identical viewports; the Sync tab itself is new.
    const before = async (path, name, readyText) => {
      if (!BASE_ADMIN_URL) return
      const { page: basePage, errors: baseErrors } = await context.newPage()
      try {
        await basePage.goto(`${BASE_ADMIN_URL}${path}`)
        await basePage.getByText(readyText, { exact: true }).first().waitFor()
        if (path === '/admin/computers') await sharingReady(basePage)
        await basePage.evaluate(() => document.fonts.ready)
        await shot(basePage, `before-${name}`, true)
        assert.deepEqual(baseErrors, [])
      } finally { await basePage.close() }
    }
    const pill = page.getByTestId('folder-sync-state')
    // Every refused API call is named, so a stray failure is never just a toast in a picture.
    const refused = []
    page.on('response', (response) => {
      if (response.url().includes('/api/') && response.status() >= 400) {
        refused.push(`${response.request().method()} ${new URL(response.url()).pathname} ${response.status()}`)
      }
    })
    const syncRow = () => prisma.executorFolderSync.findUniqueOrThrow({ where: { executorId: pc.id } })
    try {
      // 1. The request leads the computer's Overview.
      await page.goto(`${ADMIN_URL}/admin/computers/${pc.id}`)
      const banner = page.locator('[data-folder-sync-request]')
      await banner.waitFor()
      await before(`/admin/computers/${pc.id}`, '01-overview-request', pc.label)
      await shot(page, '01-overview-request', true)

      // 2. Documents points at it too (the strip shows on a wide screen only).
      if (viewport === 'desktop') {
        await page.goto(`${ADMIN_URL}/knowledge-base`)
        const chip = page.locator('[data-folder-sync-chip]')
        await chip.waitFor()
        assert.match(await chip.innerText(), /Studio PC/)
        await before('/knowledge-base', '02-documents-chip-request', 'My Documents')
        await shot(page, '02-documents-chip-request', true)
        await chip.click()
        await page.waitForURL(/\/admin\/computers\/.+\?tab=sync/)
        await page.goto(`${ADMIN_URL}/admin/computers/${pc.id}`)
        await banner.waitFor()
      }

      // 3. Allow, after the disclosure.
      await banner.getByRole('button', { name: 'Review and allow' }).click()
      await page.waitForURL(/tab=sync/)
      const allow = page.locator('[data-folder-sync-allow]')
      await allow.waitFor()
      assert.match(await allow.innerText(), /unencrypted/)
      await shot(page, '03-sync-request')
      await page.getByRole('button', { name: 'Allow sync on this computer' }).click()
      await page.waitForFunction(() => document.querySelector('[data-testid="folder-sync-state"]')?.textContent === 'Starting')
      assert.equal((await syncRow()).status, 'live')
      await shot(page, '04-allowed')

      // 4. A report arrives: the tab redraws from the owner's socket, no reload.
      const firstConflict = randomUUID()
      const occurredAt = new Date(Date.now() - 5 * 60_000).toISOString()
      await pc.machine.report({
        state: 'needs_attention', counts: { pendingUploads: 1, pendingDownloads: 2, openConflicts: 4, notSynced: 3 },
        conflicts: [
          { clientConflictId: firstConflict, kind: 'conflicted_copy', reason: 'edited_on_both_sides',
            relPath: 'My Documents/Quarterly plan for the board meeting.md', pageId: myDocs.page.id,
            copy: { relPath: 'My Documents/Quarterly plan (conflicted copy).md', pageId: null },
            occurredAt, headVersionId: null },
          { clientConflictId: randomUUID(), kind: 'quarantined', reason: 'read_only_spreadsheet',
            relPath: 'Specs/Budget.xlsx', pageId: null,
            copy: { relPath: 'Specs/Budget (your edit – not synced).xlsx', pageId: null },
            occurredAt, headVersionId: null },
          // A whole space closed by a colleague: nothing to decide, and not "a document".
          { clientConflictId: randomUUID(), kind: 'info', reason: 'access_removed',
            relPath: 'Marketing & Sales', pageId: null, copy: null, occurredAt, headVersionId: null },
          // A file moved into another space's folder was put back.
          { clientConflictId: randomUUID(), kind: 'info', reason: 'moved_to_other_space',
            relPath: 'Specs/Launch plan.md', pageId: null, copy: null, occurredAt, headVersionId: null },
        ],
      })
      await page.waitForFunction(() => document.querySelector('[data-testid="folder-sync-state"]')?.textContent === 'Needs you',
        undefined, { timeout: 30_000 })
      assert.equal(await page.locator('[data-sync-conflict-path]').count(), 4)
      // Only the edit made in both places is a decision; the rest are notes.
      const notes = page.locator('[data-sync-notes]')
      assert.equal(await notes.locator('[data-sync-conflict-path]').count(), 3)
      assert.equal(await notes.getByText('Quarterly plan for the board meeting.md').count(), 0)
      await notes.getByText('You no longer have access to this space in Nessie', { exact: false }).waitFor()
      await notes.getByText('Files can’t move between spaces', { exact: false }).waitFor()
      assert.equal(await page.getByText('this document', { exact: false }).count(), 0)
      await page.getByText('3 items aren’t synced', { exact: false }).waitFor()
      if (viewport === 'phone') {
        const pathFits = await page.locator('[data-sync-conflict-path]').first().evaluate((node) => {
          const title = node.parentElement
          return title.scrollWidth <= title.clientWidth + 1 && title.getBoundingClientRect().height > 24
        })
        assert.equal(pathFits, true, 'the full long conflict path wraps without clipping')
      }
      await shot(page, '05-live-conflicts')

      // 5. The new alert row opens Sync without naming the computer or file.
      // Local mode lacks UOA alert-reader authority; only that response is
      // projected from this run's persisted row for the browser rendering check.
      const bell = await fetch(`${API_URL}/api/v1/messaging/alerts/summary`, { headers: { authorization: `Bearer ${seed.token}` } })
      if (!bell.ok) {
        assert.equal(bell.status, 503)
        await installLocalAlertFixture(page, prisma, pc.id)
        console.log('folder-sync e2e: local alert-reader fixture; API gate covers authorization')
      }
      await page.goto(`${ADMIN_URL}/alerts`)
      const row = page.getByText('A synced file changed in two places and needs your decision.').first()
      await row.waitFor()
      assert.equal(await row.getByText(pc.label, { exact: false }).count(), 0)
      assert.equal(await row.getByText('Quarterly plan', { exact: false }).count(), 0)
      await shot(page, '06-alerts', true)
      await row.click()
      await page.waitForURL((url) => url.pathname === `/admin/computers/${pc.id}` && url.searchParams.get('tab') === 'sync')
      await page.locator('[data-sync-conflict-path]').first().waitFor()

      // 6. Open document goes to the page in Documents.
      await page.getByRole('button', { name: 'Open document' }).first().click()
      await page.waitForURL(new RegExp(`pageId=${myDocs.page.id}`))
      await page.goBack()
      await page.locator('[data-sync-conflict-path]').first().waitFor()

      // 7. Keep mine marks the row as being applied on the computer.
      const first = page.locator('li', { has: page.getByText('Quarterly plan for the board meeting.md') })
      await first.getByRole('button', { name: 'Keep mine' }).click()
      await first.getByRole('status').waitFor()
      const kept = await prisma.executorFolderSyncConflict.findFirstOrThrow({
        where: { executorId: pc.id, clientConflictId: firstConflict },
      })
      assert.equal(kept.state, 'resolving')
      assert.equal(kept.resolution, 'keep_mine')
      await shot(page, '07-resolving')

      // 8. A choice against a row that moved on is refused; the screen says so and re-reads.
      const second = page.locator('li', { has: page.getByText('Budget.xlsx') })
      await prisma.executorFolderSyncConflict.updateMany({
        where: { executorId: pc.id, reason: 'read_only_spreadsheet' }, data: { occurredAt: new Date() },
      })
      await second.getByRole('button', { name: 'Dismiss' }).click()
      await page.getByText('This changed while you were looking.', { exact: false }).waitFor()
      // Said once: the app-wide error toast stays quiet about a refusal the page shows.
      await page.waitForTimeout(500)
      assert.equal(await page.getByText('Something went wrong', { exact: false }).count(), 0)
      await shot(page, '08-stale-choice')
      await second.getByRole('button', { name: 'Dismiss' }).click()
      await second.waitFor({ state: 'detached' })

      // 9. Held deletions: put the files back.
      const batchId = randomUUID()
      await pc.machine.report({
        state: 'needs_attention', counts: { heldDeletes: 14 },
        heldDeletes: { batchId, count: 14, reason: 'mass_delete', sample: [
          'UnlikeOtherAI/Specs/Roadmap.md', 'UnlikeOtherAI/Specs/Launch checklist.md', 'UnlikeOtherAI/Specs/Pricing.md',
        ] },
      })
      await page.getByRole('button', { name: 'Put the files back' }).waitFor({ timeout: 30_000 })
      const heldSection = page.locator('section').filter({ has: page.getByRole('button', { name: 'Put the files back' }) }).last()
      await heldSection.scrollIntoViewIfNeeded()
      await shot(page, '09-held-deletes', true)
      await page.getByRole('button', { name: 'Put the files back' }).click()
      for (let attempt = 0; attempt < 30 && (await syncRow()).heldDeletesDecision !== 'restore'; attempt += 1) {
        await page.waitForTimeout(250)
      }
      assert.equal((await syncRow()).heldDeletesDecision, 'restore')

      // 10. A settled report cannot hide a choice the computer has not acknowledged.
      await pc.machine.report({ state: 'up_to_date', counts: {} })
      await page.waitForFunction(() => document.querySelector('[data-testid="folder-sync-state"]')?.textContent === 'Syncing',
        undefined, { timeout: 30_000 })
      await shot(page, '10-awaiting-resolution')
      await pc.machine.report({ state: 'up_to_date', counts: {}, resolved: [{ clientConflictId: firstConflict, resolution: 'keep_mine' }] })
      await page.waitForFunction(() => document.querySelector('[data-testid="folder-sync-state"]')?.textContent === 'Up to date',
        undefined, { timeout: 30_000 })
      await shot(page, '10-up-to-date')
      await page.goto(`${ADMIN_URL}/admin/computers`)
      await page.locator('[data-computer-syncing]').first().waitFor()
      await sharingReady(page)
      const iconsFit = await page.locator('[data-computer-syncing]').evaluateAll((nodes) => nodes.every((node) => {
        const box = node.getBoundingClientRect()
        const row = node.parentElement.getBoundingClientRect()
        return box.right <= row.right + 1 && box.left >= row.left - 1 && box.right <= window.innerWidth
      }))
      assert.equal(iconsFit, true, 'sync indicators remain inside the computer row')
      await before('/admin/computers', '11-computers-list', pc.label)
      await shot(page, '11-computers-list', true)
      if (viewport === 'desktop') {
        // The admin follows the person's own theme, not the OS: switch it for one picture.
        const theme = me.preferences?.theme ?? 'system'
        await call('/api/auth/me/preferences', { body: { theme: 'midnight' }, method: 'PATCH', token: seed.token })
        await page.goto(`${ADMIN_URL}/admin/computers/${pc.id}?tab=sync`)
        await pill.waitFor()
        await shot(page, '12-up-to-date-dark')
        await call('/api/auth/me/preferences', { body: { theme }, method: 'PATCH', token: seed.token })
        await page.goto(`${ADMIN_URL}/admin/computers/${pc.id}?tab=sync`)
        await pill.waitFor()
      }
      if (viewport === 'phone') {
        await page.goto(`${ADMIN_URL}/admin/computers/${pc.id}?tab=sync`)
        await pill.waitFor()
      }

      // 11. Pause, resume, turn off.
      await page.getByRole('button', { name: 'Pause' }).click()
      await page.waitForFunction(() => document.querySelector('[data-testid="folder-sync-state"]')?.textContent === 'Paused')
      await shot(page, '13-paused')
      await page.getByRole('button', { name: 'Resume' }).click()
      await page.getByRole('button', { name: 'Pause' }).waitFor()
      await page.getByRole('button', { name: 'Turn off', exact: true }).click()
      await page.getByTestId('confirm-dialog-confirm').waitFor()
      await shot(page, '14-turn-off-confirm', true)
      await page.getByTestId('confirm-dialog-confirm').click()
      await page.waitForFunction(() => document.querySelector('[data-testid="folder-sync-state"]')?.textContent === 'Off')
      assert.equal((await syncRow()).status, 'disabled')
      await shot(page, '15-off')
      assert.deepEqual(errors, [])
      assert.equal(await page.getByText('Something went wrong', { exact: false }).count(), 0)
      // No change the journey made was refused except the stale choice it
      // provokes (step 8). Reads are left out: a local stack refuses some
      // background reads of its own (alerts and billing 503, missing avatars 404).
      const unexpected = refused.filter((line) => !line.startsWith('GET ')
        && !/\/conflicts\/[^/]+\/resolve 409$/.test(line))
      assert.deepEqual(unexpected, [])
      console.log(`folder-sync e2e: ${viewport} passed`)
    } catch (error) {
      failed = true
      await shot(page, '99-failure').catch(() => undefined)
      console.error(`folder-sync e2e: ${viewport} failed — ${error instanceof Error ? error.stack : String(error)}`)
      console.error(`folder-sync e2e: ${viewport} refused changes — ${
        refused.filter((line) => !line.startsWith('GET ')).join('; ') || 'none'}`)
    } finally {
      await context.close()
    }
  }
  if (failed) process.exitCode = 1
} catch (error) {
  if (!process.exitCode) {
    process.exitCode = 1
    console.error(error)
  }
} finally {
  await browser?.close()
  await prisma.$disconnect()
  if (admin) await stopProcess(admin)
  if (api) await stopProcess(api)
}
