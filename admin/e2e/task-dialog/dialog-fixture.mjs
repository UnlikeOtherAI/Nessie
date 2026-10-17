import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { deflateSync } from 'node:zlib'

import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'

/**
 * The ticket dialog, rendered (docs/plans/2026-09-21-ticket-comments-
 * attachments-labels/delivery.md §6.5).
 *
 * A pure fixture over a stubbed ApiClient: the real TaskDialog, KanbanCard and
 * Board → Settings → Labels, no database. What it pins is geometry and
 * behaviour a unit test cannot see — Documents sitting directly under the
 * description in the left column rather than under the whole grid, the Labels
 * field staying a compact growing field instead of a wall of every label, the
 * token field's keys, the three read-only states, the phone's stacked order,
 * a label list that is the ticket's board's and no other's, and a file removed
 * with a reason that stays on the ticket (board-labels-and-attachment-
 * removal.md §10.5) — and every state is screenshotted under
 * e2e/screenshots/task-dialog/. Ticket types — Board → Settings → Types and
 * the dialog's Type field — are `types-run.mjs` (shots 40–44), and epics —
 * an epic's tickets and a ticket's Epic field — `epics-run.mjs` (45–49).
 */

export const SHOTS = process.env.NESSIE_TASK_DIALOG_ARTIFACTS_DIR ?? resolve(REPO_ROOT, 'e2e/screenshots/task-dialog')
export const shot = (name) => resolve(SHOTS, name)

// A 320×180 gradient PNG, so a resolved description image is visibly an image.
export const png = (() => {
  const width = 320
  const height = 180
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const crc = (buffer) => {
    let c = 0xffffffff
    for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type, data) => {
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type), data])
    const sum = Buffer.alloc(4)
    sum.writeUInt32BE(crc(body))
    return Buffer.concat([length, body, sum])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 2
  const rows = []
  for (let y = 0; y < height; y += 1) {
    const row = Buffer.alloc(1 + width * 3)
    for (let x = 0; x < width; x += 1) {
      row[1 + x * 3] = 40 + Math.round((x / width) * 160)
      row[2 + x * 3] = 80 + Math.round((y / height) * 120)
      row[3 + x * 3] = 200
    }
    rows.push(row)
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ])
})()

export const uploads = { hold: false, count: 0, documentFail: false }

export const PROJECT = '10000000-0000-4000-8000-000000000002'
export const BOARD = '10000000-0000-4000-8000-000000000003'
export const OTHER_BOARD = '10000000-0000-4000-8000-000000000008'
export const OTHER_PROJECT = '10000000-0000-4000-8000-000000000009'
export const PERSON = '20000000-0000-4000-8000-000000000001'
export const IMAGE_ID = '40000000-0000-4000-8000-000000000001'
export const REMOVED_ID = '40000000-0000-4000-8000-000000000005'

// The settings scenario stores a token so the session restores as an owner;
// every other scenario has none and stays signed out, as it always has.
export const me = {
  auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local-bootstrap' },
  context: { bootstrapMode: false, channelId: null, organizationId: '10000000-0000-4000-8000-000000000001', projectId: null, teamId: null },
  session: { issuedAt: '2026-09-20T09:00:00.000Z', sessionId: '90000000-0000-4000-8000-000000000001' },
  user: { displayName: 'Ondřej Rafaj', email: 'ondrej@example.test', id: PERSON, roleIds: ['owner'] },
}

/** Bytes leave through fetch/XHR, not the ApiClient: answer them here. */
export const routeBytes = async (context) => {
  await context.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/auth/refresh') {
      await route.fulfill({ body: '{"error":{"message":"signed out"}}', contentType: 'application/json', status: 401 })
      return
    }
    if (url.pathname === '/api/auth/me') {
      if (!route.request().headers().authorization) {
        await route.fulfill({ body: '{"error":{"message":"signed out"}}', contentType: 'application/json', status: 401 })
      } else {
        await route.fulfill({ body: JSON.stringify({ data: me }), contentType: 'application/json', status: 200 })
      }
      return
    }
    if (url.pathname.startsWith('/api/attachments/')) {
      await route.fulfill({ body: png, contentType: 'image/png', status: 200 })
      return
    }
    if (/^\/api\/knowledge-base\/tasks\/[^/]+\/files$/.test(url.pathname)) {
      if (uploads.documentFail) {
        uploads.documentFail = false
        await route.fulfill({ body: '{"error":{"message":"Document upload failed"}}', contentType: 'application/json', status: 500 })
        return
      }
      const created = { id: '70000000-0000-4000-8000-000000000020', kind: 'file',
        spaceId: '70000000-0000-4000-8000-000000000009', status: 'published', title: 'brief.txt' }
      await route.request().frame().evaluate((page) => window.taskDialogDocumentUploaded(page), created)
      await route.fulfill({ body: JSON.stringify({ data: created }), contentType: 'application/json', status: 201 })
      return
    }
    if (url.pathname === '/api/uploads') {
      if (uploads.hold) return // never answered: the upload stays in flight
      uploads.count += 1
      const id = `80000000-0000-4000-8000-${String(uploads.count).padStart(12, '0')}`
      await route.fulfill({
        body: JSON.stringify({ data: {
          createdAt: new Date().toISOString(), filename: 'notes.txt', id, kind: 'file', mime: 'text/plain',
          organizationId: '10000000-0000-4000-8000-000000000001', sizeBytes: '12', hasThumbnail: false,
        } }),
        contentType: 'application/json',
        status: 201,
      })
      return
    }
    await route.fulfill({ body: '{"error":{"message":"not in fixture"}}', contentType: 'application/json', status: 404 })
  })
}

export const open = async (context, query) => {
  const page = await context.newPage()
  await page.goto(`${ADMIN_URL}/e2e/task-dialog/index.html?${query}`)
  await page.locator('[data-ready="true"]').waitFor()
  return page
}

export const box = async (locator) => {
  const found = await locator.boundingBox()
  assert.ok(found, 'element is laid out')
  return found
}

export const pillNames = (dialog) =>
  dialog.locator('.admin-token-input').first().locator('.admin-label-pill-name').allInnerTexts()

/** Screenshots wait for overlay motion to finish: a mid-fade popover is invisible in a still. */
export const settled = async (page) => {
  await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== 'running'))
  await page.waitForTimeout(150)
}

export const calls = (page) => page.evaluate(() => window.taskDialogCalls)

/**
 * A removed file (§9.6): dimmed, the `Removed` pill, the second line naming
 * who removed it, when and why — and Download still offered, Remove not.
 */
export const assertRemovedRow = async (attachments, { byName, id = REMOVED_ID, reason }) => {
  const row = attachments.locator(`li[data-attachment-id="${id}"]`)
  assert.equal(await row.getAttribute('data-attachment-removed'), 'true')
  await row.getByText('Removed', { exact: true }).waitFor()
  const line = row.getByTestId('attachment-removal')
  await line.getByText(byName, { exact: true }).waitFor()
  const text = (await line.innerText()).replace(/\s+/g, ' ').trim()
  assert.match(text, /^Removed by .+?\s*·\s*(just now|\d+ (min|h|d) ago)/u, text)
  await line.getByText(reason, { exact: true }).waitFor()
  const filename = await row.locator('.task-attachment-name').innerText()
  assert.equal(await row.getByRole('button', { name: `Download ${filename}` }).count(), 1, 'a removed file still downloads')
  assert.equal(await row.getByRole('button', { name: `Remove ${filename}` }).count(), 0, 'and is not removed twice')
  const opacity = await row.locator('.task-attachment-name').evaluate((node) => Number(getComputedStyle(node).opacity))
  assert.ok(opacity < 0.75, `the removed name is dimmed (${opacity})`)
  const decoration = await row.locator('.task-attachment-name').evaluate((node) => getComputedStyle(node).textDecorationLine)
  assert.equal(decoration, 'none', 'never struck through')
  return row
}

/** The z-index an overlay's scrim computes: the scrim is its panel's parent. */
export const scrimLayer = (panel) => panel.evaluate((node) => getComputedStyle(node.parentElement).zIndex)

/**
 * The full-size viewer opened from inside the ticket dialog is the sanctioned
 * `blocking` nesting (docs/navigation/overlays.md §7): it paints above the
 * dialog and owns Back, so Back closes the viewer and leaves the ticket open.
 * As a second `modal` it tied with the dialog on layer and Back priority, and
 * the registry's stable sort gave Back to the first registered — the dialog —
 * closing the ticket beneath a viewer left open over nothing.
 */
export const assertViewerOwnsBack = async (page, opener, { label, screenshot }) => {
  const dialog = page.getByRole('dialog', { name: 'Task details' })
  await opener.click()
  const viewer = page.getByTestId('attachment-viewer')
  await viewer.waitFor()
  assert.equal(await scrimLayer(viewer), '80', `${label}: the viewer's scrim is on the blocking layer`)
  assert.equal(await scrimLayer(dialog), '70', `${label}: the ticket dialog stays on the modal layer beneath`)
  assert.equal(
    await page.evaluate(() => window.taskDialogBack.active()),
    'overlay:attachment-viewer',
    `${label}: Back belongs to the viewer while it is open`,
  )
  if (screenshot) {
    await settled(page)
    await page.screenshot({ path: shot(screenshot) })
  }
  assert.equal(await page.evaluate(() => window.taskDialogBack.press()), 'overlay:attachment-viewer')
  await viewer.waitFor({ state: 'detached' })
  assert.ok(await dialog.isVisible(), `${label}: Back closed the viewer and left the ticket dialog open`)
  const owner = await page.evaluate(() => window.taskDialogBack.active())
  assert.ok(owner?.startsWith('overlay:') && owner !== 'overlay:attachment-viewer',
    `${label}: the ticket dialog owns Back again (${owner})`)
}

export const assertDetails = async (page) => {
  const dialog = page.getByRole('dialog', { name: 'Task details' })
  await dialog.waitFor()
  const description = dialog.getByTestId('task-description-read')
  await description.waitFor()
  assert.equal(await description.getAttribute('aria-expanded'), 'false')
  assert.equal(await description.getByRole('listitem').count(), 0, 'the description rests as one line')
  assert.ok((await box(description)).height < 45, 'compact description')
  assert.equal(await dialog.getByRole('toolbar', { name: 'Formatting' }).count(), 0)

  // Documents directly under the description, in the LEFT column — not under
  // the whole grid, which is where it sat and why labels pushed it down.
  const head = await box(dialog.locator('.task-dialog-head'))
  const meta = await box(dialog.locator('.task-dialog-meta'))
  const descriptionBox = await box(description)
  const documents = await box(dialog.getByTestId('task-documents'))
  const attachmentsBox = await box(dialog.getByTestId('task-attachments'))
  const commentsBox = await box(dialog.getByTestId('task-comments'))
  assert.ok(meta.x > head.x + head.width - 1, 'meta is the right column')
  assert.ok(Math.abs(documents.x - head.x) < 2, 'Documents is in the left column')
  assert.ok(documents.y >= descriptionBox.y + descriptionBox.height, 'Documents follows the description')
  assert.ok(documents.y - (descriptionBox.y + descriptionBox.height) < 40, 'Documents sits directly under it')
  assert.ok(attachmentsBox.y > documents.y && commentsBox.y > attachmentsBox.y, 'then Attachments, then Comments')
  assert.ok(documents.y < meta.y + meta.height, 'Documents starts beside the meta column, not below it')

  // Labels: four pills in one compact field, not a wall of every label.
  assert.deepEqual(await pillNames(dialog), ['Bug', 'Frontend', 'Performance', 'Design'])
  const field = await box(dialog.locator('.admin-token-input').first())
  assert.ok(field.height < 110, `the labels field stays compact (${field.height}px)`)
  assert.equal(await page.getByRole('listbox', { name: 'Labels' }).count(), 0, 'no label list until the field is used')

  const attachments = dialog.getByTestId('task-attachments')
  assert.equal(await attachments.locator('li[data-attachment-id]').count(), 4)
  await attachments.getByText('in description').waitFor()
  await attachments.getByText('Checkout redesign — Figma').waitFor()
  await attachments.getByText('Could not copy from Linear').waitFor()
  assert.equal(await attachments.getByRole('link', { name: 'Open in Linear ↗' }).count(), 1)
  await assertRemovedRow(attachments, { byName: 'Jana Nováková', reason: '“Superseded by v2”' })
  // The header counts live rows, then the removed ones.
  await attachments.getByText('Attachments · 3 · 1 removed').waitFor()

  const comments = dialog.getByTestId('task-comments')
  assert.equal(await comments.locator('li[data-comment-id]').count(), 3)
  await comments.getByText('Petr Linear').waitFor()
  await comments.getByText('Perf agent').waitFor()
  await comments.getByText('Ondřej Rafaj', { exact: true }).waitFor()
  assert.equal(await comments.getByText('Nessie only').count(), 2, 'the agent and own comments stayed in Nessie')
  assert.equal(await comments.getByRole('button', { name: 'Comment actions' }).count(), 1, 'only the own comment')
  await comments.getByText('Comments post to Linear as Ondřej Rafaj.').waitFor()
  return dialog
}
