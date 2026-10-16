import assert from 'node:assert/strict'
import { channels, installAutomations } from './fixture.mjs'

export const scenarios = ['admin', 'member'].flatMap(role => [false, true].map(sharedTemplate => ({
  id: `perf-09-automation-controls-${role}-${sharedTemplate ? 'deep-installation' : 'deep-template'}`,
  ticket: 'PERF-09', fixtureMode: 'mock-http', samples: 1, warmups: 0,
  description: 'Projected latest status avoids history fan-out while Run now, Pause and Open retain their doorways',
  prepare: async ({ context }) => {
    const fixture = await installAutomations(context, { role, sharedTemplate })
    if (role === 'admin') {
      let delayed = false
      await context.route('**/api/workflows?*', async route => {
        if (!delayed) {
          delayed = true
          // Author metadata must remain owned after the installation stage opens.
          await new Promise(done => setTimeout(done, 250))
        }
        return route.fallback()
      })
    }
    if (sharedTemplate) {
      let delayed = false
      await context.route('**/api/workflow-installations?*', async route => {
        const params = new URL(route.request().url()).searchParams
        if (!delayed && params.has('workflowTemplateId') && !params.has('installationId')) {
          delayed = true
          // The template stage covers its parent before this dependent page arrives.
          await new Promise(done => setTimeout(done, 150))
        }
        return route.fallback()
      })
    }
    return fixture
  },
  run: async ({ page, baseURL, fixture }) => {
    await page.goto(`${baseURL}/channels/${channels[0].id}?tab=automations`, { waitUntil: 'domcontentloaded' })
    const owner = page.getByTestId('channel-automations-panel')
    const first = owner.locator(`[data-installation-id="${fixture.rows[0].id}"]`)
    await first.getByTestId('channel-automation-last-run').filter({ hasText: 'Last run: Completed' }).waitFor()
    await owner.locator(`[data-installation-id="${fixture.rows[1].id}"]`).getByText('Never run', { exact: true }).waitFor()
    assert.equal(await owner.locator(`[data-installation-id="${fixture.rows[2].id}"]`)
      .getByTestId('channel-automation-last-run').count(), 0,
      'an omitted older-server projection is unknown, not Never run')
    assert.equal(fixture.reads.filter(read => read.path.endsWith('/runs')).length, 0)
    await first.getByRole('button', { name: 'Run now', exact: true }).click()
    await first.getByTestId('channel-automation-last-run').filter({ hasText: 'Last run: Pending' }).waitFor()
    if (role === 'admin') {
      await first.getByRole('button', { name: 'Pause', exact: true }).click()
      await first.getByRole('button', { name: 'Resume', exact: true }).waitFor()
      assert.equal(await first.getByRole('button', { name: 'Run now', exact: true }).isDisabled(), true)
      await first.getByRole('button', { name: 'Resume', exact: true }).click()
      await first.getByRole('button', { name: 'Pause', exact: true }).waitFor()
    } else assert.equal(await owner.getByTestId('channel-automation-pause').count(), 0)
    // The immediate mutation read is held at Pending; no run-detail observer is mounted.
    fixture.rows[0].latestRun.status = 'running'
    await first.getByTestId('channel-automation-last-run').filter({ hasText: 'Last run: Running' }).waitFor()
    fixture.rows[0].latestRun.status = 'completed'
    await first.getByTestId('channel-automation-last-run').filter({ hasText: 'Last run: Completed' }).waitFor()
    const terminalReads = fixture.reads.filter(read => read.path === '/api/workflow-installations').length
    await page.waitForTimeout(3200)
    assert.equal(fixture.reads.filter(read => read.path === '/api/workflow-installations').length, terminalReads,
      'a terminal-only page does not continue polling')
    assert.equal(fixture.reads.filter(read => read.path.endsWith('/runs')).length, 0)
    for (let pageNumber = 1; pageNumber <= 5; pageNumber++) {
      await owner.getByRole('button', { name: 'Next page', exact: true }).click()
      await owner.locator(`[data-installation-id="${fixture.rows[25 * pageNumber].id}"]`).waitFor()
    }
    const target = fixture.rows[136]
    const targetRow = owner.locator(`[data-installation-id="${target.id}"]`)
    assert.equal(fixture.reads.filter(read => read.path.endsWith('/runs')).length, 0)
    await Promise.all([
      page.waitForResponse(response => new URL(response.url()).pathname ===
        `/api/workflow-installations/${target.id}/runs` && response.status() === 200),
      targetRow.getByRole('button', { name: 'Open', exact: true }).click(),
    ])
    const query = new URL(page.url()).searchParams
    assert.equal(query.get('template'), target.workflowTemplateId)
    assert.equal(query.get('installation'), target.id)
    await page.getByRole('heading', { name: target.workflowTemplateName, exact: true }).first().waitFor()
    await page.getByText('Runs', { exact: true }).first().waitFor()
    assert.ok(fixture.reads.some(read => read.path === `/api/workflow-installations/${target.id}/runs`))
    assert.equal(fixture.reads.filter(read => read.path === `/api/workflows/${target.workflowTemplateId}`).length,
      role === 'admin' && !sharedTemplate ? 1 : 0, 'only an entitled author fetches a missing-page template record')
    const exact = fixture.reads.filter(read => read.path === '/api/workflow-installations' && read.installationId)
    assert.equal(exact.length, sharedTemplate ? 1 : 0)
    if (sharedTemplate) assert.deepEqual(exact[0], { path: '/api/workflow-installations', limit: 1,
      installationId: target.id, workflowTemplateId: target.workflowTemplateId })
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { name: target.workflowTemplateName, exact: true }).first().waitFor()
    await page.getByText('Runs', { exact: true }).first().waitFor()
    if (role === 'admin' && sharedTemplate) {
      await page.goto(`${baseURL}/admin/automations?tab=workflows&template=${target.workflowTemplateId}`,
        { waitUntil: 'domcontentloaded' })
      const total = page.getByTestId('workflow-template-installation-total')
      await total.filter({ hasText: '137 total' }).waitFor()
      const list = page.getByRole('list', { name: 'Installations', exact: true })
      const pager = page.getByTestId('workflow-template-installation-pagination')
      await list.getByRole('button', { name: `Installation ${fixture.rows[0].id.slice(0, 8)}`, exact: false }).waitFor()
      for (let pageNumber = 1; pageNumber <= 5; pageNumber++) {
        await pager.getByRole('button', { name: 'Next page', exact: true }).click()
        await list.getByRole('button', { name: `Installation ${fixture.rows[25 * pageNumber].id.slice(0, 8)}`,
          exact: false }).waitFor()
      }
      assert.equal(await total.textContent(), '137 total')
      assert.equal(await list.getByRole('button').count(), 12)
      assert.equal(await pager.getByRole('button', { name: 'Next page', exact: true }).isDisabled(), true)
      const selectedPage = new URL(page.url()).searchParams.get('installations-cursor')
      await list.getByRole('button', { name: `Installation ${target.id.slice(0, 8)}`, exact: false }).click()
      assert.equal(new URL(page.url()).searchParams.get('installation'), target.id)
      await page.getByText('Runs', { exact: true }).first().waitFor()
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.getByText('Runs', { exact: true }).first().waitFor()
      const restored = new URL(page.url()).searchParams
      assert.equal(restored.get('installation'), target.id)
      assert.equal(restored.get('installations-page'), '5')
      assert.equal(restored.get('installations-cursor'), selectedPage)
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
  },
  finalize: ({ result, fixture }) => {
    result.assertions = { role, sharedTemplate, projectedLastRun: true, preInteractionRunHistoryReads: 0,
      runNowRefresh: true, pauseControls: role === 'admin', owningHistoryDoorway: true,
      terminalOnSameMountedTab: true, terminalStopsPagePoll: true,
      owningTemplatePager: role === 'admin' && sharedTemplate, delayedPrerequisitePage: sharedTemplate,
      delayedTemplateCatalogue: role === 'admin',
      postInteractionHistoryRequests: fixture.reads.filter(read => read.path.endsWith('/runs')).length }
  },
})))
