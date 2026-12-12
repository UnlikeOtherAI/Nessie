// A failed-run bell link is a durable reader state, not an owner-only pane:
// both an administrator and a channel-entitled member can open it cold,
// reload it, and use the run column's one Back doorway.
import { openViewportContext } from '../lib/browser.mjs'
import { createChecks } from '../lib/expect.mjs'
import { gotoPath, shot } from '../lib/page.mjs'
import { seedWorkflowFailureAlert } from '../lib/seed.mjs'

const proveColdLink = async (page, runId, screenshot) => {
  const runTitle = `Run ${runId.slice(0, 8)}`
  const path = `/admin/automations?tab=workflows&failedRuns=1&run=${runId}`
  const heading = page.getByRole('heading', { level: 2, name: runTitle, exact: true }).last()

  await gotoPath(page, path)
  await heading.waitFor()
  await page.reload()
  await heading.waitFor()
  const opened = await heading.isVisible()
  const frame = screenshot ? await shot(page, 'desktop-workflow-failure-alert', screenshot) : undefined
  await page.getByRole('button', { name: `Back from ${runTitle}`, exact: true }).click()
  await page.waitForURL(/\/admin\/automations\?tab=workflows&failedRuns=1$/u)
  await heading.waitFor({ state: 'hidden' })

  return { backClosed: true, frame, opened }
}

const proveInstallationBack = async (page, fixture) => {
  const installPath = `/admin/automations?tab=workflows&installation=${fixture.installationId}`
  await gotoPath(page, `${installPath}&run=${fixture.runId}`)
  const runTitle = `Run ${fixture.runId.slice(0, 8)}`
  await page.getByText('The workflow failed for navigation coverage.', { exact: true }).last().waitFor()
  await page.reload()
  await page.getByText('The workflow failed for navigation coverage.', { exact: true }).last().waitFor()
  await page.getByRole('button', { name: `Back from ${runTitle}`, exact: true }).click()
  await page.waitForURL((url) => url.searchParams.get('installation') === fixture.installationId && !url.searchParams.has('run'))
  await page.getByRole('heading', { name: `Installation ${fixture.installationId.slice(0, 8)}`, exact: true }).waitFor()
}

export const desktopWorkflowFailureAlert = {
  name: 'desktop-workflow-failure-alert',
  run: async ({ page, seed }) => {
    const checks = createChecks('desktop-workflow-failure-alert')
    const fixture = await seedWorkflowFailureAlert(seed)

    const admin = await proveColdLink(page, fixture.runId)
    checks.ok('an administrator opens the exact failed run cold', admin.opened)
    checks.ok('administrator Back leaves the failed-run detail', admin.backClosed)

    const template = fixture.firstTemplate
    const selection = new URLSearchParams({
      tab: 'workflows', template: template.id, search: 'Catalog', 'templates-limit': '10',
      'templates-page': '1', 'templates-cursor': fixture.nextCursor,
    })
    await gotoPath(page, `/admin/automations?${selection}`)
    const templateHeading = page.getByRole('heading', { name: template.name, exact: true }).first()
    await templateHeading.waitFor()
    await page.getByRole('button', { name: 'Open in designer', exact: true }).click()
    await page.waitForURL((url) => url.pathname.endsWith(`/designer/${template.id}`))
    await page.reload()
    await page.getByRole('button', { name: 'Back from Workflow designer', exact: true }).click()
    await page.waitForURL((url) => [...selection].every(([key, value]) => url.searchParams.get(key) === value))
    await templateHeading.waitFor()
    const installed = page.waitForResponse((response) => response.request().method() === 'POST'
      && response.url().endsWith(`/api/v1/workflows/${template.id}/install`) && response.ok())
    await page.getByRole('button', { name: 'Install', exact: true }).click()
    await installed
    checks.ok('an off-page selection opens its own designer and installs the same template after Back', true)

    const readerContext = await openViewportContext(page.context().browser(), { name: 'desktop', token: fixture.readerToken })
    try {
      const { page: readerPage } = await readerContext.newPage()
      const reader = await proveColdLink(readerPage, fixture.runId, '00-reader-failed-run')
      checks.ok('a channel-entitled reader opens the exact failed run cold', reader.opened)
      checks.ok('reader Back leaves the failed-run detail', reader.backClosed)
      checks.equal(
        'the Workflows page has no recording-drafts doorway',
        await readerPage.getByRole('button', { name: /demonstration drafts/i }).count(),
        0,
      )

      await proveInstallationBack(readerPage, fixture)
      checks.ok('channel workflow address survives reload and Back opens its installation', true)

      await gotoPath(readerPage, `/admin/automations?tab=workflows&installation=${fixture.hiddenInstallationId}`)
      await readerPage.getByText('Workflows could not be loaded.', { exact: true }).waitFor()
      checks.equal('an unavailable installation offers no start action', await readerPage.getByRole('button', { name: 'Start run' }).count(), 0)

      const frames = reader.frame ? [reader.frame] : []
      checks.close()
      return { checks: checks.checks, frames }
    } finally {
      await readerContext.close()
    }
  },
  viewport: 'desktop',
}

// A phone stacks the columns as navigation layers. Playwright's strict click
// must find one accessible Back on the run, whichever doorway opened it.
export const phoneWorkflowRunBack = {
  name: 'phone-workflow-run-back',
  viewport: 'phone',
  run: async ({ page, seed }) => {
    const checks = createChecks('phone-workflow-run-back')
    const fixture = await seedWorkflowFailureAlert(seed)
    await proveColdLink(page, fixture.runId)
    await page.getByRole('heading', { name: /^Failed runs \(\d+\)$/i }).waitFor()
    checks.ok('Back from the reloaded run returns to failed runs', true)
    await proveInstallationBack(page, fixture)
    checks.ok('Back from the reloaded installation run returns to its exact installation', true)
    checks.close()
    return { checks: checks.checks, frames: [] }
  },
}
