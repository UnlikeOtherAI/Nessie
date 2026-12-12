import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

import { adminUrl, startAdmin } from '../connected-mail/servers.mjs'
import { createCommsPage } from './browser-context.mjs'
import { createCommsFixtures } from './fixtures.mjs'

/*
 * Create a ticket from a Clients conversation
 * (docs/standards/clients-conversation-tickets.md), against a mocked API, at
 * desktop and phone width: More › Create ticket drafts the ticket, the person
 * picks files and creates it, the conversation then lists it; a failed draft
 * leaves a working form; the message menu anchors the draft on its message.
 */

const viewports = [[1280, 900], [390, 844]]
const shots = process.env.COMMS_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'clients-tickets')
await mkdir(shots, { recursive: true })

const uuid = (n) => `c0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ids = { project: uuid(1), board: uuid(2), bug: uuid(3), feature: uuid(4), epic: uuid(5), file: uuid(6) }
const now = '2026-11-17T12:00:00.000Z'
const project = {
  avatarAttachmentId: null, avatarEmoji: null, channelCount: 0, createdAt: now, id: ids.project,
  memberCount: 3, name: 'KiloMayo app', organizationId: uuid(90), teamCount: 1,
}
const board = {
  id: ids.board, projectId: ids.project, name: 'Dev', systemNameKey: null, iconEmoji: null, isDefault: true,
  archivedAt: null, managedSourceId: null, position: 0, filter: { sources: 'all' },
  columns: [{ id: uuid(7), boardId: ids.board, name: 'To do', systemNameKey: null, category: 'todo',
    position: 0, iconEmoji: null, stateBindings: [] }],
}
const types = [['Bug', ids.bug, 'standard'], ['Feature', ids.feature, 'standard'], ['Epic', ids.epic, 'epic']]
  .map(([name, id, role], position) => ({ id, boardId: ids.board, projectId: ids.project, name, systemNameKey: null,
    color: '#22c55e', icon: role === 'epic' ? 'epic' : 'feature', role, position, taskCount: 0, createdAt: now }))
const draftAnswer = {
  draft: {
    title: 'Export to PDF fails for invoices over 50 lines',
    purpose: 'The client cannot export large invoices, which blocks their month-end close.',
    detail: '## Problem\nExport to PDF fails for invoices with more than 50 lines.\n\n## Client impact\nMonth-end close is blocked.',
    typeId: ids.bug, priority: 'high', language: 'en',
  },
  span: null,
  files: [{ attachmentId: ids.file, messageId: uuid(8), name: 'export-error.png', contentType: 'image/png', suggested: true }],
  examplesUsed: 3,
  truncated: false,
}

const json = (route, data, status = 200) => route.fulfill({
  status, contentType: 'application/json',
  body: JSON.stringify(status < 400 ? { data } : { error: { code: data, message: 'Refused' } }),
})

const admin = await startAdmin()
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })

const createTicketPage = async (width, height, { failFirstDraft = false } = {}) => {
  const fixture = createCommsFixtures()
  const { context, page } = await createCommsPage(browser, fixture, width, height)
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('console', (message) => {
    const text = message.text()
    // The dev admin's analytics beacon cannot reach its host from the test browser.
    if (message.type() !== 'error' || text.includes('status of 502') || text.includes('/_metrics/')
      || text.includes('net::ERR_FAILED')) return
    errors.push(text)
  })
  page.on('response', (response) => { if (response.status() >= 500) errors.push(`${response.status()} ${response.url()}`) })
  const drafts = []
  const creates = []
  const tickets = []
  let failNext = failFirstDraft
  // The ticket dialog's other project reads (fields, labels, iterations, members): none here.
  await context.route(`**/api/v1/tasks/projects/${ids.project}/**`, (route) => json(route, []))
  await context.route('**/api/v1/tasks/projects', (route) => json(route, [project]))
  await context.route(`**/api/v1/tasks/projects/${ids.project}/boards`, (route) => json(route, [board]))
  await context.route(`**/api/v1/tasks/projects/${ids.project}/boards/${ids.board}/types`, (route) => json(route, { types }))
  await context.route('**/api/v1/comms/conversations/*/ticket-draft', (route, request) => {
    drafts.push(request.postDataJSON())
    if (failNext) {
      failNext = false
      return json(route, 'DRAFT_UNAVAILABLE', 502)
    }
    return json(route, draftAnswer)
  })
  await context.route('**/api/v1/comms/conversations/*/tickets', (route, request) => {
    if (request.method() === 'GET') return json(route, { tickets, hidden: 1 })
    const body = request.postDataJSON()
    creates.push(body)
    tickets.unshift({ taskId: body.requestId, projectId: body.projectId, title: body.title, status: 'inbox' })
    // A whole ticket record, as the server answers a create.
    return json(route, {
      id: body.requestId, organizationId: uuid(90), projectId: body.projectId, boardId: board.id,
      iterationId: null, storyPoints: null, fieldValues: {}, externalLink: null, agentId: null,
      parentTaskId: null, type: null, runId: null, status: 'inbox', priority: body.priority ?? 'medium',
      dueDate: null, archivedAt: null, title: body.title, purpose: body.purpose ?? null, detail: body.detail ?? null,
      assigneeUserId: null, assigneeAgentId: null, assigneeName: null, ownerUserId: null, ownerName: null,
      createdByUserId: uuid(91), labels: [], commentCount: 0, attachmentCount: 1, viewerCanEdit: true,
      createdAt: now, updatedAt: now, columnId: board.columns[0].id, position: 0,
    }, 201)
  })
  return { context, page, errors, fixture, drafts, creates }
}

const fail = async (page, errors, name, error) => {
  await page.screenshot({ path: join(shots, `${name}-failed.png`), fullPage: true }).catch(() => undefined)
  process.stdout.write(`FAIL ${name}: ${error?.stack ?? error}\nerrors: ${JSON.stringify(errors)}\n`)
  process.exitCode = 1
}

const openMore = async (page) => {
  await page.getByRole('button', { name: 'More actions', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Create ticket', exact: true }).click()
}

try {
  for (const [width, height] of viewports) {
    const { context, page, errors, fixture, drafts, creates } = await createTicketPage(width, height)
    try {
      await page.goto(`${adminUrl}/comms/conversations/${fixture.ids.conversation}`, { waitUntil: 'domcontentloaded' })
      await page.getByRole('button', { name: 'More actions', exact: true }).waitFor()
      await openMore(page)
      const dialog = page.getByRole('dialog')
      await dialog.getByText(/conversation/).first().waitFor()
      // The destination is asked first; the draft starts once the board is known.
      const title = dialog.getByRole('textbox', { name: /Title/ })
      await page.waitForFunction((expected) => [...document.querySelectorAll('[role="dialog"] input')]
        .some((input) => input.value === expected), draftAnswer.draft.title, { timeout: 15_000 })
      assert.equal(drafts.length, 1)
      assert.equal(drafts[0].projectId, ids.project)
      assert.equal(await title.inputValue(), draftAnswer.draft.title)
      await dialog.getByText('Written in English').waitFor()
      const file = dialog.getByRole('checkbox', { name: 'export-error.png' })
      assert.equal(await file.isChecked(), true, 'the file the draft named starts ticked')
      await dialog.getByText('Everyone who can open KiloMayo app will be able to read this ticket and the files you tick.').waitFor()
      await page.screenshot({ path: join(shots, `drafted-${width}.png`), fullPage: true })

      // Draft again asks before replacing what is there.
      await dialog.getByRole('button', { name: 'Draft again' }).click()
      await dialog.getByRole('textbox', { name: 'What the draft should focus on' }).fill('only the export bug')
      await dialog.getByRole('button', { name: 'Draft', exact: true }).click()
      await page.getByRole('button', { name: 'Replace', exact: true }).click()
      await page.waitForFunction(() => true)
      for (let tries = 0; tries < 100 && drafts.length < 2; tries += 1) await page.waitForTimeout(50)
      assert.equal(drafts[1].instruction, 'only the export bug')

      await dialog.getByRole('button', { name: 'Create task' }).click()
      for (let tries = 0; tries < 100 && creates.length < 1; tries += 1) await page.waitForTimeout(50)
      assert.equal(creates.length, 1)
      assert.equal(creates[0].title, draftAnswer.draft.title)
      assert.equal(creates[0].typeId, ids.bug)
      assert.deepEqual(creates[0].conversationAttachmentIds, [ids.file])
      await page.getByRole('dialog').waitFor({ state: 'detached' })
      // The conversation now names its ticket and counts the one this reader cannot open.
      await page.getByText(`Ticket: ${draftAnswer.draft.title}`).waitFor()
      await page.getByText('1 ticket you can’t open').waitFor()
      await page.screenshot({ path: join(shots, `linked-${width}.png`), fullPage: true })
      assert.deepEqual(errors, [])
      process.stdout.write(`PASS create from conversation ${width}px\n`)
    } catch (error) {
      await fail(page, errors, `create-${width}`, error)
    } finally {
      await context.close()
    }
  }

  // A failed draft leaves a form the person can fill in themselves, and Retry asks again.
  {
    const { context, page, errors, fixture, drafts } = await createTicketPage(1280, 900, { failFirstDraft: true })
    try {
      await page.goto(`${adminUrl}/comms/conversations/${fixture.ids.conversation}`, { waitUntil: 'domcontentloaded' })
      // Started from one message: the draft is asked to centre on it.
      await page.getByRole('button', { name: 'Message actions' }).last().click()
      await page.getByRole('menuitem', { name: 'Create ticket from this message', exact: true }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByText('The draft could not be written. Try again, or write the ticket yourself.').waitFor()
      assert.match(drafts[0].anchorMessageId ?? '', /^[0-9a-f-]{36}$/)
      await page.screenshot({ path: join(shots, 'draft-failed-1280.png'), fullPage: true })
      await dialog.getByRole('button', { name: 'Try again' }).click()
      await page.waitForFunction((expected) => [...document.querySelectorAll('[role="dialog"] input')]
        .some((input) => input.value === expected), draftAnswer.draft.title, { timeout: 15_000 })
      assert.equal(drafts.length, 2)
      // 502 responses are the scripted failure, not a page error.
      assert.deepEqual(errors.filter((entry) => !entry.includes('ticket-draft')), [])
      process.stdout.write('PASS message menu anchors the draft; a failed draft recovers\n')
    } catch (error) {
      await fail(page, errors, 'draft-failed', error)
    } finally {
      await context.close()
    }
  }
} finally {
  await browser.close()
  await admin.stop()
}
