import assert from 'node:assert/strict'
import { TaskTicketWorkRecordSchema } from '@nessie/schemas'
import { channels, ids, installBaselineFixture, uid } from '../perf-00/baseline-fixture.mjs'
import { go, observeScripts } from './startup.mjs'

const imageId = uid(9000)
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
export const prepareTicketFixture = async ({ context, page }) => {
  const fixture = observeScripts(page, await installBaselineFixture(context))
  const at = '2026-10-16T09:00:00.000Z'
  fixture.task = { id: uid(300), organizationId: ids.org, projectId: ids.project, boardId: ids.board,
    title: 'Performance ticket 1', purpose: null, detail: 'Existing description', status: 'inbox', priority: 'medium',
    agentId: null, parentTaskId: null, type: null, runId: null, iterationId: null, storyPoints: null,
    fieldValues: {}, externalLink: null, dueDate: null, archivedAt: null, assigneeUserId: null, assigneeAgentId: null,
    assigneeName: null, ownerUserId: ids.user, ownerName: 'Reader', createdByUserId: ids.user, labels: [],
    commentCount: 0, attachmentCount: 0, viewerCanEdit: true, createdAt: at, updatedAt: at,
    columnId: '11111111-1111-4111-8111-000000000006', position: 0,
    boardPlacement: { boardId: ids.board, columnId: '11111111-1111-4111-8111-000000000006' },
    parent: null, progress: null }
  fixture.created = []
  fixture.updates = []
  fixture.uploads = 0
  fixture.links = []
  const work = TaskTicketWorkRecordSchema.parse({ records: [], delegated: [], lastSkip: null,
    history: [], viewerCanEditBoard: true })
  fixture.consoleErrors = []
  page.on('console', (message) => {
    if (message.type() === 'error') fixture.consoleErrors.push(message.text())
  })
  await context.route('**/api/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const json = (data) => route.fulfill({ json: { data } })
    if (path === '/api/uploads') {
      fixture.uploads += 1
      return json({ id: imageId, organizationId: ids.org, uploaderId: ids.user, kind: 'image', mime: 'image/png',
        filename: 'performance.png', sizeBytes: String(image.length), width: 1, height: 1,
        hasThumbnail: false, createdAt: at })
    }
    if (path === `/api/attachments/${imageId}/download` || path === `/api/attachments/${imageId}`) {
      return route.fulfill({ contentType: 'image/png', body: image })
    }
    if (path === '/api/tasks' && request.method() === 'POST') {
      fixture.created.push(request.postDataJSON())
      return json({ ...fixture.task, ...request.postDataJSON(), id: uid(301) })
    }
    if (path === `/api/tasks/${fixture.task.id}`) {
      if (request.method() === 'PATCH') {
        const update = request.postDataJSON()
        fixture.updates.push(update)
        Object.assign(fixture.task, update)
      }
      return json(fixture.task)
    }
    if (path === '/api/tasks') return json([fixture.task])
    if (path.includes('/boards/') && path.endsWith('/tasks')) {
      return json({ tasks: [fixture.task], truncated: false, epics: [] })
    }
    if (path === `/api/tasks/${fixture.task.id}/attachments`) {
      if (request.method() === 'POST') fixture.links.push(...request.postDataJSON().attachmentIds)
      return json({ attachments: [] })
    }
    if (path === `/api/tasks/${fixture.task.id}/comments`) return json({ comments: [], nextCursor: null, total: 0 })
    if (path === `/api/tasks/${fixture.task.id}/checklist`) return json(null)
    if (path === `/api/tasks/${fixture.task.id}/work`) return json(work)
    if (path === `/api/threads/${channels[0].defaultThreadId}/messages`) {
      return route.fulfill({ json: { data: [{ id: uid(8000), threadId: channels[0].defaultThreadId,
        role: 'assistant', agentId: null, userId: null, rootMessageId: null, reactions: [], createdAt: at,
        content: 'A ticket from this conversation',
        metadata: { taskPresentation: { taskId: fixture.task.id, schemaVersion: 1 } } }],
      meta: { hasMore: false, nextCursor: null, prevCursor: null } } })
    }
    return route.fallback()
  })
  return fixture
}
const prepare = prepareTicketFixture
const assertNoRenderFailures = async ({ fixture }) => {
  assert.deepEqual(fixture.consoleErrors, [], 'Ticket flow must have no console or caught React render errors')
}

const dialog = (page) => page.getByRole('dialog').filter({ has: page.getByRole('textbox', { name: /^Title/ }) })
const openDescription = async (page, initialText) => {
  await dialog(page).getByTestId('task-description-read').click()
  const editor = dialog(page).getByRole('textbox', { name: 'Description', exact: true })
  await editor.waitFor()
  // Tiptap schedules its initial selection/focus after mounting. A visible
  // contenteditable alone can precede that selection and race Playwright fill.
  await page.waitForFunction(({ text }) => {
    const field = document.querySelector('[role="textbox"][aria-label="Description"]')
    return field === document.activeElement && field.textContent === text
  }, { text: initialText })
  return editor
}
const openShellTicket = async (page) => {
  if (page.viewportSize().width < 640) {
    await page.waitForFunction(() => typeof window.__nessieCreateFromPhoneMenu === 'function')
    await page.evaluate(() => window.__nessieCreateFromPhoneMenu('ticket'))
  } else {
    await page.getByRole('button', { name: 'Create new', exact: true }).filter({ visible: true }).first().click()
    await page.getByRole('button', { name: /Ticket Add a ticket to a project board/ }).click()
  }
  await dialog(page).waitFor()
}

export const scenarios = [
  { id: 'perf-01-shell-ticket-draft-upload', ticket: 'PERF-01', fixtureMode: 'mock-http',
    description: 'Desktop/native-phone Create ticket retains a dismissed description/image draft and submits it once',
    prepare: async (input) => {
      const fixture = await prepare(input)
      if (input.viewport === 'phone') await input.context.addInitScript(() => {
        window.ReactNativeWebView = { postMessage: () => undefined }
        window.__nessieNativeShell = { platform: 'ios', formFactor: 'phone' }
      })
      return fixture
    },
    run: async ({ page, baseURL, fixture }) => {
      await go(page, baseURL, `/channels/${channels[0].id}`)
      await page.getByText('A ticket from this conversation', { exact: true }).waitFor()
      assert.ok(![...fixture.scripts.keys()].some((path) => /(?:TaskDialog|MarkdownEditor)-/.test(path)))
      await openShellTicket(page)
      await dialog(page).getByRole('textbox', { name: /^Title/ }).fill('Retained startup ticket draft')
      const editor = await openDescription(page, '')
      await editor.fill('Description retained across dismissal')
      await dialog(page).getByTestId('markdown-editor-image-input').setInputFiles({
        name: 'performance.png', mimeType: 'image/png', buffer: image })
      await page.waitForFunction(() => document.querySelector('[contenteditable="true"] img')?.getAttribute('src'))
      await page.keyboard.press('Escape')
      await dialog(page).waitFor({ state: 'hidden' })
      await openShellTicket(page)
      assert.equal(await dialog(page).getByRole('textbox', { name: /^Title/ }).inputValue(),
        'Retained startup ticket draft')
      await openDescription(page, 'Description retained across dismissal')
      await dialog(page).getByRole('textbox', { name: 'Description', exact: true })
        .getByText('Description retained across dismissal').waitFor()
      await dialog(page).getByRole('button', { name: 'Create task', exact: true }).click()
      await dialog(page).waitFor({ state: 'hidden' })
      assert.equal(fixture.created.length, 1)
      assert.match(fixture.created[0].detail, /Description retained across dismissal/)
      assert.ok(fixture.created[0].attachmentIds.includes(imageId))
      assert.equal(fixture.uploads, 1)
    }, finalize: assertNoRenderFailures },
  ...['board', 'chat'].map((doorway) => ({
    id: `perf-01-${doorway}-ticket-editor`, ticket: 'PERF-01', fixtureMode: 'mock-http',
    description: `${doorway} ticket edits through the shared dialog/editor`, prepare,
    run: async ({ page, baseURL, fixture }) => {
      await go(page, baseURL, doorway === 'board' ? `/projects/${ids.project}/board` : `/channels/${channels[0].id}`)
      if (doorway === 'board') {
        await page.locator('[data-kanban-card]').filter({ hasText: 'Performance ticket 1' }).first().click()
      } else {
        await page.getByRole('button', { name: 'Open Performance ticket 1', exact: true }).first().click()
      }
      await dialog(page).waitFor()
      const editor = await openDescription(page, 'Existing description')
      const replacement = `Description edited from ${doorway}`
      await editor.press('ControlOrMeta+A')
      await page.keyboard.insertText(replacement)
      assert.equal(await editor.innerText(), replacement)
      const saved = page.waitForResponse((response) => new URL(response.url()).pathname === `/api/tasks/${fixture.task.id}`
        && response.request().method() === 'PATCH' && response.request().postDataJSON()?.detail === replacement)
      await dialog(page).getByRole('button', { name: 'Done', exact: true }).click()
      assert.equal((await saved).status(), 200)
      await page.waitForFunction((text) => document.querySelector('[data-testid="task-description-read"]')?.textContent
        === text, replacement)
      await dialog(page).getByRole('button', { name: 'Close', exact: true }).last().click()
      await dialog(page).waitFor({ state: 'hidden' })
      assert.ok(fixture.updates.some((update) => update.detail === replacement))
      if (doorway === 'board') {
        await page.locator('[data-kanban-card]').filter({ hasText: 'Performance ticket 1' }).first().click()
      } else {
        await page.getByRole('button', { name: 'Open Performance ticket 1', exact: true }).first().click()
      }
      await dialog(page).waitFor()
      assert.equal(await dialog(page).getByTestId('task-description-read').textContent(), replacement)
    },
    finalize: assertNoRenderFailures,
  })),
]
