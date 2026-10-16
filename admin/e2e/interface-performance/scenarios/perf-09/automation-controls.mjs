import assert from 'node:assert/strict'
import { channels, installAutomations } from './fixture.mjs'

export const scenarios = ['admin', 'member'].flatMap(role => [false, true].map(sharedTemplate => ({
  id: `perf-09-automation-controls-${role}-${sharedTemplate ? 'deep-installation' : 'deep-template'}`,
  ticket: 'PERF-09', fixtureMode: 'mock-http', samples: 1, warmups: 0,
  description: 'Projected latest status avoids history fan-out while Run now, Pause and Open retain their doorways',
  prepare: ({ context }) => installAutomations(context, { role, sharedTemplate }),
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
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
  },
  finalize: ({ result, fixture }) => {
    result.assertions = { role, sharedTemplate, projectedLastRun: true, preInteractionRunHistoryReads: 0,
      runNowRefresh: true, pauseControls: role === 'admin', owningHistoryDoorway: true,
      postInteractionHistoryRequests: fixture.reads.filter(read => read.path.endsWith('/runs')).length }
  },
})))
