import assert from 'node:assert/strict'
import { openViewportContext } from '../navigation/lib/browser.mjs'
import { waitForStackSettled } from '../navigation/lib/freeze.mjs'

const boardPath = (projectId) => `/api/v1/tasks/projects/${projectId}/boards`

const serverFailure = (route) => route.fulfill({
  body: JSON.stringify({ error: { code: 'TEST_FAILURE', message: 'fixture failure' } }),
  contentType: 'application/json',
  status: 500,
})

/**
 * Uses a fresh query client so the failed initial reads cannot be satisfied by
 * another project-usability step. It proves both recovery paths and that a
 * project switch never paints the preceding board while its own read is held.
 */
export const exerciseProjectLoadFailures = async ({
  adminUrl,
  api,
  browser,
  destinationProject,
  project,
  runId,
  shot,
  sourceBoard,
  token,
}) => {
  const sourceTask = await api('/api/v1/tasks', {
    body: { boardId: sourceBoard.id, projectId: project.id, title: `Load boundary ${runId}` },
    method: 'POST',
    token,
  })
  let failBoards = false
  let failProjectDocs = false
  // Navigation prewarms sidebar projects, so hold even the first destination read.
  let releaseDestinationBoards
  const destinationGate = new Promise((resolve) => { releaseDestinationBoards = resolve })
  const routeRequest = async (route) => {
    const request = new URL(route.request().url())
    if (failBoards && request.pathname === boardPath(project.id)) return serverFailure(route)
    if (
      failProjectDocs
      && route.request().method() === 'POST'
      && request.pathname === `/api/v1/knowledge/projects/${project.id}/documents`
    ) return serverFailure(route)
    if (request.pathname === boardPath(destinationProject.id)) {
      await destinationGate
    }
    return route.continue()
  }
  const context = await openViewportContext(browser, { name: 'desktop', route: routeRequest, token })
  const target = await context.newPage()
  const { page } = target

  try {
    failBoards = true
    await page.goto(`${adminUrl}/projects/${project.id}/board`, { waitUntil: 'domcontentloaded' })
    const boardFailure = page.getByText("Couldn't load boards.").filter({ has: page.getByRole('button', { name: 'Retry', exact: true }) })
    await boardFailure.waitFor()
    await page.getByText('Could not load boards.', { exact: true }).waitFor()
    assert.equal(
      await page.getByText('There are no boards yet.', { exact: true }).count(),
      0,
      'a failed board read does not claim the project has no boards in its sidebar doorway',
    )
    await boardFailure.getByRole('button', { name: 'Retry', exact: true }).waitFor()
    await shot(page, 'desktop-project-board-load-failure')
    failBoards = false
    await boardFailure.getByRole('button', { name: 'Retry', exact: true }).click()
    await page.locator('[data-kanban-board-viewport]').waitFor()
    await page.getByText(sourceTask.title, { exact: true }).waitFor()
    await shot(page, 'desktop-project-board-load-recovered')

    // The Docs tab resolves its canonical folder before loading its contents.
    failProjectDocs = true
    await page.goto(`${adminUrl}/projects/${project.id}/docs`, { waitUntil: 'domcontentloaded' })
    const docsFailure = page.getByText('Couldn’t load these documents.')
    await docsFailure.waitFor()
    assert.equal(
      await page.getByText('Nothing here yet', { exact: false }).count(),
      0,
      'a failed space read does not claim the folder is empty',
    )
    await docsFailure.getByRole('button', { name: 'Retry', exact: true }).waitFor()
    await shot(page, 'desktop-project-docs-load-failure')
    failProjectDocs = false
    await docsFailure.getByRole('button', { name: 'Retry', exact: true }).click()
    // Recovered means the failure is gone and the browser is on screen — not
    // any particular folder contents, which depend on what this project
    // happens to have been seeded with.
    await docsFailure.waitFor({ state: 'detached' })
    await page.locator('[data-finder-status-bar]').first().waitFor()
    await shot(page, 'desktop-project-docs-load-recovered')

    await page.goto(`${adminUrl}/projects/${project.id}/board?board=${sourceBoard.id}`, { waitUntil: 'domcontentloaded' })
    await page.getByText(sourceTask.title, { exact: true }).waitFor()
    await page.getByRole('button', { name: `Expand ${destinationProject.name} sections` }).click()
    const destinationSections = page.locator(`[id$="-${destinationProject.id}-sections"]`)
    await destinationSections.waitFor()
    // The section list's Boards opens the project's working board.
    await destinationSections.getByRole('link', { name: 'Boards', exact: true }).click()
    await page.waitForFunction(
      (projectId) => window.location.pathname === `/projects/${projectId}/board`,
      destinationProject.id,
    )
    await waitForStackSettled(page)
    const destinationLayer = page
      .locator('[data-phone-navigation-layer="current"][data-phone-navigation-route="projects:project"]')
    await destinationLayer.waitFor()
    await destinationLayer.getByRole('status', { name: 'Loading boards…', exact: true }).waitFor()
    assert.equal(
      await destinationLayer.getByText(sourceTask.title, { exact: true }).count(),
      0,
      'the active destination never renders a prior project’s task while its own board read is pending',
    )
    assert.equal(
      await destinationLayer.locator('[data-kanban-board-viewport]').count(),
      0,
      'the active destination does not retain a prior project board during its own read',
    )
    await shot(page, 'desktop-project-destination-load-pending')
    releaseDestinationBoards()
    await destinationLayer.locator('[data-kanban-board-viewport]').waitFor()
  } finally {
    releaseDestinationBoards()
    await target.close()
    await context.close()
  }

  return sourceTask
}
