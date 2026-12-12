#!/usr/bin/env node
// Real-browser project management journey. It adopts the shared dev servers.

import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { PrismaClient } from '@prisma/client'
import { ADMIN_URL, API_URL, databaseUrl } from '../navigation/lib/config.mjs'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { seedTeam, call } from '../navigation/lib/seed.mjs'
import { waitForUrl } from '../navigation/lib/servers.mjs'
import {
  exerciseBoardManagement,
  exerciseBoardManagementPhone,
  exerciseBoardManagementTablet,
} from './board-management.mjs'
import {
  exerciseRichBoardAssignees,
  exerciseRichBoardAssigneesPhone,
} from './rich-assignees.mjs'
import { exerciseProjectAdministrationPermissions } from './project-administration-permissions.mjs'
import { exerciseProjectDirectory } from './project-directory.mjs'
import { exerciseProjectLoadFailures } from './project-load-failures.mjs'
import { exerciseTicketActivity, exerciseTicketActivityPhone } from './ticket-activity.mjs'

const SCREENSHOTS = fileURLToPath(new URL('../../../e2e/screenshots/project-usability/', import.meta.url))
const runId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`

const skip = (reason) => { console.log(`project-usability e2e: SKIPPED — ${reason}`); process.exit(0) }
const api = async (path, { body, method = 'GET', token } = {}) => {
  const response = await fetch(`${API_URL}${path}`, {
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    method,
  })
  const text = await response.text()
  const payload = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`${method} ${path} → ${response.status} ${text.slice(0, 300)}`)
  return payload?.data ?? payload
}
const goto = async (page, path) => {
  await page.goto(`${ADMIN_URL}${path}`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-kanban-board-viewport]', { timeout: 60_000 })
}
const openNewTask = async (page) => {
  const action = page.locator('[data-page-header-action="new-task"]:visible')
  if (await action.count()) await action.first().click()
  else { await page.getByRole('button', { name: 'More page actions' }).click(); await page.getByRole('menuitem', { name: 'New task' }).click() }
  return page.getByRole('dialog', { name: 'New task' })
}
const createTask = async (page, title, detail) => {
  const dialog = await openNewTask(page)
  await dialog.getByRole('textbox', { name: 'Title' }).fill(title)
  if (detail) await dialog.getByRole('textbox', { name: 'Description' }).fill(detail)
  await dialog.getByRole('button', { name: 'Create task' }).click()
  await dialog.waitFor({ state: 'hidden' })
  await page.locator('[data-kanban-card]').filter({ hasText: title }).waitFor()
}
const editTask = async (page, title, editedTitle, column) => {
  await page.locator('[data-kanban-card]').filter({ hasText: title }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Task details' })
  if (editedTitle) await dialog.getByRole('textbox', { name: 'Title' }).fill(editedTitle)
  if (column) await dialog.getByLabel('Column').selectOption(column.id)
  // Each field saves as it changes; Close sends a title that is still being typed.
  await dialog.getByRole('button', { name: 'Close', exact: true }).last().click()
  await dialog.waitFor({ state: 'hidden' })
}
const waitForBoardTask = async (token, projectId, boardId, title, expectedColumnId) => {
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    const task = (await api(`/api/v1/tasks/projects/${projectId}/boards/${boardId}/tasks`, { token })).tasks.find((item) => item.title === title)
    if (task && (!expectedColumnId || task.columnId === expectedColumnId)) return task
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(`board ${boardId} did not expose ${JSON.stringify(title)}`)
}
const waitForTaskDetail = async (page, task) => {
  const dialog = page.getByRole('dialog', { name: 'Task details' })
  await dialog.getByRole('textbox', { name: 'Title' }).waitFor()
  assert.equal(
    await dialog.getByRole('textbox', { name: 'Title' }).inputValue(),
    task.title,
    'the shared task dialog shows the ticket selected by navigation',
  )
  return dialog
}
const waitForTaskLocation = async (page, projectId, boardId, taskId, taskPresent, explicitBoard = true) => {
  await page.waitForFunction(
    ({ expectedBoardId, expectedPathname, expectedTaskId, taskPresent, explicitBoard }) => {
      const url = new URL(window.location.href)
      return url.pathname === expectedPathname
        && (explicitBoard
          ? url.searchParams.get('board') === expectedBoardId
          : !url.searchParams.has('board'))
        && (taskPresent ? url.searchParams.get('task') === expectedTaskId : !url.searchParams.has('task'))
    },
    {
      expectedBoardId: boardId,
      expectedPathname: `/projects/${projectId}/board`,
      expectedTaskId: taskId,
      explicitBoard,
      taskPresent,
    },
  )
}
const touchSwipe = async (page, { fromX, fromY, toX, toY = fromY }) => {
  const client = await page.context().newCDPSession(page)
  try {
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: fromX, y: fromY }] })
    for (let step = 1; step <= 8; step += 1) await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: fromX + ((toX - fromX) * step) / 8, y: fromY + ((toY - fromY) * step) / 8 }] })
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  } finally { await client.detach() }
}
const shot = async (page, name) => {
  if (process.env.PROJECT_USABILITY_SCREENSHOTS !== '1') return
  await mkdir(SCREENSHOTS, { recursive: true })
  await page.screenshot({ path: `${SCREENSHOTS}/${name}.png`, fullPage: false })
}
const observeBrowserDiagnostics = (target) => {
  target.page.on('console', (message) => {
    if (message.type() === 'error') target.errors.push(`console: ${message.text()} (${message.location().url})`)
  })
}
const captureFailure = async (target, name) => {
  if (!target) return
  const { errors, page } = target
  console.error(`project-usability e2e: ${name} failed at ${page.url()}`)
  if (errors.length > 0) console.error(`project-usability e2e: ${name} browser errors:\n  ${errors.join('\n  ')}`)
  await mkdir(SCREENSHOTS, { recursive: true })
  await page.screenshot({ path: `${SCREENSHOTS}/failure-${name}.png`, fullPage: false }).catch((error) => {
    console.error(`project-usability e2e: could not capture ${name}: ${error.message}`)
  })
}
const clearFixtureKnowledge = async (projectId) => {
  const prisma = new PrismaClient()
  try {
    const [pages, spaces] = await Promise.all([
      prisma.knowledgePage.findMany({
        where: { projectId },
        select: { id: true, taskId: true },
      }),
      prisma.knowledgeSpace.findMany({
        where: { projectId },
        select: { id: true, name: true },
      }),
    ])
    // This runner creates the project itself. Task detail now reaches the
    // shared TaskDocuments surface, which legitimately provisions pages for
    // any task opened in the journey, so cleanup owns this project's complete
    // knowledge subtree rather than assuming one task created every page.
    if (pages.length > 0) {
      await prisma.knowledgePage.deleteMany({ where: { id: { in: pages.map((page) => page.id) } } })
    }
    if (spaces.length > 0) {
      await prisma.knowledgeSpace.deleteMany({ where: { id: { in: spaces.map((space) => space.id) } } })
    }
  } finally {
    await prisma.$disconnect()
  }
}

const main = async () => {
  if (!databaseUrl()) skip('DATABASE_URL is not set')
  try {
    await waitForUrl(`${API_URL}/api/health`, { label: 'API', timeoutMs: 20_000 })
    await waitForUrl(ADMIN_URL, { label: 'admin', timeoutMs: 20_000 })
  } catch (error) { skip(error.message) }
  const seed = await seedTeam({ output: () => '' })
  const cleanupFailures = []
  const createdTaskIds = new Set()
  let browser; let desktop; let phone; let tablet; let desktopPage; let phonePage; let tabletPage
  let project; let loadFailureProject; let redirectedProject; let sourceBoard; let boardAId; let boardBId
  try {
    project = await api('/api/v1/tasks/projects', {
      body: { name: `Project usability ${runId}`, teamId: seed.team.id },
      method: 'POST',
      token: seed.token,
    })
    const boards = await call(`/api/v1/tasks/projects/${project.id}/boards`, { token: seed.token })
    sourceBoard = boards.find((board) => board.isDefault) ?? boards[0]
    assert.ok(sourceBoard, 'the disposable project has a default board')
    // The seeded project is already present in the sidebar. Switching to it
    // through that real control keeps this browser's QueryClient alive.
    loadFailureProject = seed.project
    browser = await launchBrowser()
    desktop = await openViewportContext(browser, { name: 'desktop', token: seed.token })
    phone = await openViewportContext(browser, { name: 'phone', token: seed.token })
    tablet = await openViewportContext(browser, { name: 'tablet', token: seed.token })
    desktopPage = await desktop.newPage(); phonePage = await phone.newPage(); tabletPage = await tablet.newPage()
    observeBrowserDiagnostics(desktopPage); observeBrowserDiagnostics(phonePage); observeBrowserDiagnostics(tabletPage)
    const boardA = await exerciseBoardManagement({
      adminUrl: ADMIN_URL, api, call, onBoardCreated: (id) => { boardAId = id }, page: desktopPage.page,
      projectId: project.id, runId, shot, sourceBoard, token: seed.token,
    })
    await exerciseBoardManagementPhone({
      adminUrl: ADMIN_URL, board: boardA, page: phonePage.page, projectId: project.id, shot,
    })
    await exerciseBoardManagementTablet({
      adminUrl: ADMIN_URL, board: boardA, page: tabletPage.page, projectId: project.id, shot,
    })
    const viewer = (await api('/api/auth/me', { token: seed.token })).user
    await exerciseRichBoardAssignees({
      adminUrl: ADMIN_URL, board: boardA, page: desktopPage.page, projectId: project.id, shot, viewer,
    })
    await exerciseRichBoardAssigneesPhone({
      adminUrl: ADMIN_URL, board: boardA, page: phonePage.page, projectId: project.id, shot, viewer,
    })
    const boardB = await api(`/api/v1/tasks/projects/${project.id}/boards`, { body: { copyColumnsFromBoardId: boardA.id, name: `Isolation proof ${runId}` }, method: 'POST', token: seed.token })
    boardBId = boardB.id
    const [firstColumn, secondColumn] = boardA.columns
    const [boardBFirstColumn] = boardB.columns
    assert.ok(firstColumn && secondColumn && boardBFirstColumn, 'the boards have lifecycle columns')

    // The message stores ticket IDs. Opening a listed ticket must resolve its
    // current placement and show the normal ticket dialog over this chat.
    const chatTask = await api('/api/v1/tasks', {
      body: { boardId: boardA.id, projectId: project.id, title: `Chat ticket ${runId}` },
      method: 'POST',
      token: seed.token,
    })
    createdTaskIds.add(chatTask.id)
    const messagePrisma = new PrismaClient()
    try {
      await messagePrisma.message.create({
        data: {
          content: `Ticket update ${chatTask.title}`,
          metadata: {
            taskListPresentation: {
              schemaVersion: 1,
              taskIds: [chatTask.id],
            },
          },
          role: 'assistant',
          threadId: seed.channels[0].defaultThreadId,
        },
      })
    } finally {
      await messagePrisma.$disconnect()
    }
    const chatUrl = `${ADMIN_URL}/channels/${seed.channels[0].id}`
    await desktopPage.page.goto(chatUrl, { waitUntil: 'domcontentloaded' })
    const chatTicket = desktopPage.page.getByTestId('task-list-card')
      .getByRole('button').filter({ hasText: chatTask.title })
    await chatTicket.waitFor({ timeout: 60_000 })
    // Move the ticket after the list loads to exercise the live detail read.
    await api(`/api/v1/tasks/${chatTask.id}/move`, {
      body: { columnId: boardBFirstColumn.id }, method: 'POST', token: seed.token,
    })
    const chatTaskDetail = await api(`/api/v1/tasks/${chatTask.id}`, { token: seed.token })
    assert.equal(chatTaskDetail.boardPlacement?.boardId, boardB.id)
    assert.equal(chatTaskDetail.boardPlacement?.columnId, boardBFirstColumn.id)
    assert.equal(
      typeof chatTaskDetail.boardPlacement?.position,
      'number',
      'the entitled detail endpoint returns the server placement pin for cold navigation',
    )
    await chatTicket.click()
    const chatDialog = await waitForTaskDetail(desktopPage.page, chatTask)
    assert.equal(await chatDialog.getByLabel('Column').inputValue(), boardBFirstColumn.id)
    await shot(desktopPage.page, 'desktop-chat-ticket-detail')
    await desktopPage.page.keyboard.press('Escape')
    await desktopPage.page.getByRole('dialog', { name: 'Task details' }).waitFor({ state: 'hidden' })
    await chatTicket.waitFor()
    assert.equal(desktopPage.page.url(), chatUrl, 'Escape returns to the original channel and ticket card')
    console.log('project-usability e2e: opened the moved ticket in its current column and returned to chat with Escape')

    const loadFailureTask = await exerciseProjectLoadFailures({
      adminUrl: ADMIN_URL,
      api,
      browser,
      destinationProject: loadFailureProject,
      project,
      runId,
      shot,
      sourceBoard: boardA,
      token: seed.token,
    })
    createdTaskIds.add(loadFailureTask.id)
    await exerciseProjectAdministrationPermissions({
      adminUrl: ADMIN_URL, api, browser, project, runId, shot, token: seed.token,
    })
    await exerciseProjectDirectory({
      adminUrl: ADMIN_URL, api, browser, project, runId, shot, token: seed.token,
    })
    const createdTitle = `QA flow ${runId}`; const editedTitle = `QA edited ${runId}`; const touchTitle = `QA touch ${runId}`; const boardBTitle = `QA board B ${runId}`
    const excerptTitle = `QA excerpt ${runId}`
    const excerptTask = await api('/api/v1/tasks', {
      body: {
        boardId: boardA.id,
        detail: 'Long implementation detail must not replace the explicit excerpt.',
        projectId: project.id,
        purpose: 'Explicit card excerpt wins.',
        title: excerptTitle,
      },
      method: 'POST',
      token: seed.token,
    })
    createdTaskIds.add(excerptTask.id)
    await goto(desktopPage.page, `/projects/${project.id}/board?board=${boardA.id}`)
    const excerptCard = desktopPage.page.locator('[data-kanban-card]').filter({ hasText: excerptTitle })
    await excerptCard.getByText('Explicit card excerpt wins.', { exact: true }).waitFor()
    assert.equal(await excerptCard.getByText('Long implementation detail must not replace the explicit excerpt.', { exact: true }).count(), 0)
    await createTask(desktopPage.page, createdTitle, 'A durable browser flow')
    const createdTask = await waitForBoardTask(seed.token, project.id, boardA.id, createdTitle, firstColumn.id)
    createdTaskIds.add(createdTask.id)
    const createdCard = desktopPage.page.locator('[data-kanban-card]').filter({ hasText: createdTitle }).first()
    await createdCard.click()
    await waitForTaskLocation(desktopPage.page, project.id, boardA.id, createdTask.id, true)
    const existingDialog = desktopPage.page.getByRole('dialog', { name: 'Task details' })
    await existingDialog.getByRole('tab', { name: 'Checklist', exact: true }).click()
    await desktopPage.page.waitForURL(/taskTab=checklist/)
    await existingDialog.getByRole('button', { name: 'Close', exact: true }).first().click()
    await existingDialog.waitFor({ state: 'hidden' })
    await waitForTaskLocation(desktopPage.page, project.id, boardA.id, createdTask.id, false)
    assert.match(desktopPage.page.url(), /taskTab=checklist/, 'the existing task retains its selected tab')
    const retainedTabNewTask = await openNewTask(desktopPage.page)
    await retainedTabNewTask.getByRole('textbox', { name: 'Title' }).waitFor()
    await retainedTabNewTask.getByRole('button', { name: 'Create task', exact: true }).waitFor()
    await shot(desktopPage.page, 'desktop-new-task-after-checklist')
    await retainedTabNewTask.getByRole('button', { name: 'Close', exact: true }).first().click()
    await editTask(desktopPage.page, createdTitle, editedTitle, secondColumn)
    createdTaskIds.add((await waitForBoardTask(seed.token, project.id, boardA.id, editedTitle, secondColumn.id)).id)
    await shot(desktopPage.page, 'desktop-lifecycle')
    await goto(desktopPage.page, `/projects/${project.id}/board?board=${boardB.id}`)
    await desktopPage.page.locator('[data-kanban-card]').filter({ hasText: editedTitle }).waitFor({ state: 'detached' })
    assert.equal(await desktopPage.page.locator('[data-kanban-card]').filter({ hasText: editedTitle }).count(), 0, 'board B excludes board A work')
    await createTask(desktopPage.page, boardBTitle)
    const boardBTask = await waitForBoardTask(
      seed.token, project.id, boardB.id, boardBTitle, boardBFirstColumn.id,
    )
    createdTaskIds.add(boardBTask.id)
    await shot(desktopPage.page, 'desktop-isolated-board')

    // Opening a second task after a first was closed must use the exact
    // second id rather than a retained query result from the first dialog.
    await desktopPage.page.locator('[data-kanban-card]').filter({ hasText: boardBTitle }).first().click()
    await waitForTaskLocation(desktopPage.page, project.id, boardB.id, boardBTask.id, true)
    const secondDialog = await waitForTaskDetail(desktopPage.page, boardBTask)
    const taskNoteTitle = `Board B note ${runId}`
    await secondDialog.getByRole('button', { name: 'New note', exact: true }).click()
    await secondDialog.getByRole('textbox', { name: 'Note title' }).fill(taskNoteTitle)
    await secondDialog.getByRole('button', { name: 'Create', exact: true }).click()
    await desktopPage.page.waitForURL(new RegExp(`/projects/${project.id}/docs`, 'u'))
    await desktopPage.page.getByLabel('Page breadcrumbs').getByText(taskNoteTitle, { exact: true }).waitFor()
    await shot(desktopPage.page, 'desktop-task-document-project-docs')
    await desktopPage.page.goBack()
    await waitForTaskLocation(desktopPage.page, project.id, boardB.id, boardBTask.id, true)
    await waitForTaskDetail(desktopPage.page, boardBTask)
    await secondDialog.getByRole('button', { name: 'Close', exact: true }).first().click()
    await secondDialog.waitFor({ state: 'hidden' })
    await waitForTaskLocation(desktopPage.page, project.id, boardB.id, boardBTask.id, false)

    // A cold ticket link must not depend on the board page's capped, filtered
    // list. An archived ticket behind a deliberately different board still
    // resolves through the entitled detail endpoint and opens the same dialog.
    const archivedTask = await api('/api/v1/tasks', {
      body: { boardId: boardB.id, projectId: project.id, title: `Archived ticket ${runId}` },
      method: 'POST',
      token: seed.token,
    })
    await api(`/api/v1/tasks/${archivedTask.id}/transition`, {
      body: { status: 'cancelled' }, method: 'POST', token: seed.token,
    })
    assert.deepEqual(
      (await api(`/api/v1/tasks/${archivedTask.id}`, { token: seed.token })).boardPlacement,
      { boardId: boardB.id, columnId: null, position: null },
      'an archived ticket keeps its actual board while correctly resolving to no column',
    )
    await desktopPage.page.goto(
      `${ADMIN_URL}/projects/${project.id}/board?board=${boardA.id}&assignee=unassigned&task=${archivedTask.id}`,
      { waitUntil: 'domcontentloaded' },
    )
    await waitForTaskLocation(desktopPage.page, project.id, boardB.id, archivedTask.id, true)
    // URL replacement precedes the destination board's render on a cold link.
    // Close the dialog on the board whose location the assertion below verifies.
    await desktopPage.page.locator('[data-phone-navigation-layer="current"] [data-kanban-card]')
      .filter({ hasText: boardBTitle }).waitFor()
    const archivedDialog = await waitForTaskDetail(desktopPage.page, archivedTask)
    await archivedDialog.getByRole('button', { name: 'Close', exact: true }).first().click()
    await archivedDialog.waitFor({ state: 'hidden' })
    await waitForTaskLocation(desktopPage.page, project.id, boardB.id, archivedTask.id, false)

    await desktopPage.page.goto(
      `${ADMIN_URL}/projects/${project.id}/board?task=00000000-0000-4000-8000-000000000999`,
      { waitUntil: 'domcontentloaded' },
    )
    await desktopPage.page.getByText('That ticket is no longer available to you.').waitFor()
    await desktopPage.page.getByRole('button', { name: 'Close ticket' }).click()
    await desktopPage.page.getByText('That ticket is no longer available to you.').waitFor({ state: 'hidden' })

    redirectedProject = await api('/api/v1/tasks/projects', {
      body: { name: `Task redirect ${runId}`, teamId: seed.team.id },
      method: 'POST',
      token: seed.token,
    })
    const redirectBoards = await api(`/api/v1/tasks/projects/${redirectedProject.id}/boards`, { token: seed.token })
    const redirectBoard = redirectBoards.find((candidate) => candidate.isDefault) ?? redirectBoards[0]
    assert.ok(redirectBoard, 'the redirected project has a default board')
    const redirectedTask = await api('/api/v1/tasks', {
      body: { projectId: redirectedProject.id, title: `Moved project ticket ${runId}` },
      method: 'POST',
      token: seed.token,
    })
    createdTaskIds.add(redirectedTask.id)
    await desktopPage.page.goto(
      `${ADMIN_URL}/projects/${project.id}/board?board=${boardA.id}&task=${redirectedTask.id}`,
      { waitUntil: 'domcontentloaded' },
    )
    await waitForTaskLocation(
      desktopPage.page,
      redirectedProject.id,
      redirectBoard.id,
      redirectedTask.id,
      true,
      false,
    )
    const redirectedDialog = await waitForTaskDetail(desktopPage.page, redirectedTask)
    await redirectedDialog.getByRole('button', { name: 'Close', exact: true }).first().click()
    await redirectedDialog.waitFor({ state: 'hidden' })
    // Ticket activity on the real stack: Markdown description, a label made
    // through the Create row, a comment, an attachment and a Labels rename —
    // then the same ticket's details on a phone.
    const activityTask = await exerciseTicketActivity({
      adminUrl: ADMIN_URL, api, board: boardA, onTaskCreated: (id) => createdTaskIds.add(id),
      page: desktopPage.page, projectId: project.id, runId, shot, token: seed.token, viewer,
    })
    await exerciseTicketActivityPhone({
      adminUrl: ADMIN_URL, board: boardA, page: phonePage.page, projectId: project.id, runId, shot, task: activityTask,
    })
    await goto(phonePage.page, `/projects/${project.id}/board?board=${boardA.id}`)
    const touchTitles = [touchTitle, ...Array.from({ length: 7 }, (_, index) => `${touchTitle}-${index + 2}`)]
    for (const title of touchTitles) {
      await createTask(phonePage.page, title)
      createdTaskIds.add((await waitForBoardTask(
        seed.token, project.id, boardA.id, title, firstColumn.id,
      )).id)
    }
    const viewport = phonePage.page.locator('[data-kanban-board-viewport]')
    const metrics = await viewport.evaluate((node) => ({
      clientWidth: node.clientWidth, scrollWidth: node.scrollWidth,
    }))
    assert.ok(metrics.scrollWidth > metrics.clientWidth, 'a phone board exposes horizontal overflow')
    const card = phonePage.page.locator('[data-kanban-card]').filter({ hasText: touchTitle }).first()
    const handle = card.locator('[data-kanban-drag-handle]')
    const handleBox = await handle.boundingBox()
    assert.ok(handleBox && handleBox.width >= 44 && handleBox.height >= 44, 'drag handle meets 44px touch target')
    const dropzone = phonePage.page.locator(`[data-kanban-dropzone="${firstColumn.id}"]`)
    const beforeVertical = await dropzone.evaluate((node) => node.scrollTop)
    const cardBox = await card.boundingBox(); assert.ok(cardBox, 'card is visible before vertical paging')
    await touchSwipe(phonePage.page, {
      fromX: cardBox.x + cardBox.width / 3, fromY: cardBox.y + cardBox.height * 0.75,
      toX: cardBox.x + cardBox.width / 3, toY: cardBox.y + 12,
    })
    await phonePage.page.waitForTimeout(350)
    assert.ok(await dropzone.evaluate((node) => node.scrollTop) > beforeVertical, 'column scrolls vertically')
    const before = await viewport.evaluate((node) => node.scrollLeft); const viewportBox = await viewport.boundingBox(); assert.ok(viewportBox, 'board viewport is measurable')
    const horizontalCardBox = await phonePage.page.locator('[data-kanban-card]:visible').first().boundingBox(); assert.ok(horizontalCardBox, 'card is available for horizontal paging')
    await touchSwipe(phonePage.page, {
      fromX: horizontalCardBox.x + horizontalCardBox.width - 70,
      fromY: horizontalCardBox.y + horizontalCardBox.height / 2, toX: viewportBox.x + 20,
    })
    await phonePage.page.waitForTimeout(700)
    assert.ok(await viewport.evaluate((node) => node.scrollLeft) > before, 'touch swipe pages the board')
    await shot(phonePage.page, 'phone-board-scroll')
    const switcher = phonePage.page.locator(`[data-testid="board-tab-${boardB.id}"]`)
    const boardTrigger = phonePage.page.locator('button.tabbar-trigger[aria-label="Boards"]')
    assert.ok((await switcher.count()) === 1 || (await boardTrigger.count()) === 1, 'phone board switcher exposes sibling board')
    if (await switcher.count()) await switcher.click()
    else { await boardTrigger.click(); await phonePage.page.locator('[role="listbox"][aria-label="Boards"]').getByRole('option', { name: boardB.name }).click() }
    await phonePage.page.waitForURL(new RegExp(`[?&]board=${boardB.id}(?:&|$)`, 'u'))
    await phonePage.page.waitForFunction((title) => ![...document.querySelectorAll('[data-kanban-card]')].some((item) => item.textContent?.includes(title)), touchTitle, { timeout: 30_000 })
    assert.equal(await phonePage.page.locator('[data-kanban-card]').filter({ hasText: touchTitle }).count(), 0, 'board B excludes board A phone work')
    await shot(phonePage.page, 'phone-isolated-board')
  } catch (error) {
    await captureFailure(desktopPage, 'desktop')
    await captureFailure(phonePage, 'phone')
    await captureFailure(tabletPage, 'tablet')
    throw error
  } finally {
    await desktopPage?.close().catch(() => {})
    await phonePage?.close().catch(() => {})
    await tabletPage?.close().catch(() => {})
    await desktop?.close().catch(() => {})
    await phone?.close().catch(() => {})
    await tablet?.close().catch(() => {})
    await browser?.close().catch(() => {})
    for (const taskId of createdTaskIds) await api(`/api/v1/tasks/${taskId}/transition`, { body: { status: 'cancelled' }, method: 'POST', token: seed.token }).catch((error) => cleanupFailures.push(`cancel task ${taskId}: ${error.message}`))
    if (sourceBoard && boardAId) await api(`/api/v1/tasks/projects/${project.id}/boards/${sourceBoard.id}`, { body: { isDefault: true }, method: 'PATCH', token: seed.token }).catch((error) => cleanupFailures.push(`restore default board: ${error.message}`))
    for (const boardId of [boardBId, boardAId]) {
      if (!boardId) continue
      await api(`/api/v1/tasks/projects/${project.id}/boards/${boardId}/remove`, {
        body: { action: 'delete', confirmed: true, newDefaultBoardId: sourceBoard.id },
        method: 'POST',
        token: seed.token,
      }).catch((error) => cleanupFailures.push(`delete board ${boardId}: ${error.message}`))
    }
    if (redirectedProject) await clearFixtureKnowledge(redirectedProject.id).catch((error) => cleanupFailures.push(`delete redirect fixture knowledge: ${error.message}`))
    if (project) await clearFixtureKnowledge(project.id).catch((error) => cleanupFailures.push(`delete fixture knowledge: ${error.message}`))
    if (redirectedProject) await api(`/api/v1/tasks/projects/${redirectedProject.id}`, { method: 'DELETE', token: seed.token }).catch((error) => cleanupFailures.push(`delete redirect project: ${error.message}`))
    if (project) await api(`/api/v1/tasks/projects/${project.id}`, { method: 'DELETE', token: seed.token }).catch((error) => cleanupFailures.push(`delete disposable project: ${error.message}`))
  }
  if (cleanupFailures.length > 0) throw new Error(`project-usability cleanup failed:\n  ${cleanupFailures.join('\n  ')}`)
  console.log('project-usability e2e: passed (project load recovery, administration permissions, lifecycle, isolation, ticket activity, phone touch scroll)')
}

await main()
