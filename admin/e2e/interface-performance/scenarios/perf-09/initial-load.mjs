import assert from 'node:assert/strict'
import { channels, installSpaces, installAutomations } from './fixture.mjs'

// Baseline-compatible first-render controls. The acceptance journeys separately
// assert the new budgets and reachability; these record both implementations.
export const scenarios = [{
  id: 'perf-09-initial-spaces', ticket: 'PERF-09', fixtureMode: 'mock-http',
  description: 'First Saved Replies choice with 237 selected-team spaces, before and after bounded selection',
  prepare: ({ context }) => installSpaces(context),
  run: async ({ page, baseURL, fixture }) => {
    await page.goto(`${baseURL}/comms/saved-replies`, { waitUntil: 'domcontentloaded' })
    const choice = page.getByRole('combobox', { name: 'Replies space', exact: true })
    await choice.locator('option').filter({ hasText: 'Reply space 001' }).waitFor({ state: 'attached' })
    await page.getByText('Published answer 001', { exact: true }).waitFor()
    fixture.firstOptions = await choice.locator('option').count()
    fixture.firstReads = fixture.reads.length
    assert.ok(fixture.firstOptions >= 25)
    for (const name of fixture.forbiddenNames) assert.equal(await page.getByText(name, { exact: true }).count(), 0)
  },
  finalize: ({ fixture, result }) => {
    result.assertions = { firstSpaceRequests: fixture.firstReads, initiallyMountedOptions: fixture.firstOptions,
      requestedLimits: fixture.reads.map(read => read.limit),
      serverEligibilityRequested: fixture.reads.every(read => read.teamOwnedOnly === 'true') }
  },
}, {
  id: 'perf-09-initial-channel-automations', ticket: 'PERF-09', fixtureMode: 'mock-http',
  description: 'First channel Automations page and its actual catalogue/run request fan-out',
  prepare: ({ context }) => installAutomations(context),
  run: async ({ page, baseURL, fixture }) => {
    await page.goto(`${baseURL}/channels/${channels[0].id}?tab=automations`, { waitUntil: 'domcontentloaded' })
    const owner = page.getByTestId('channel-automations-panel')
    await owner.getByText('Automation 001', { exact: true }).waitFor()
    fixture.firstRows = await owner.getByTestId('channel-automation-row').count()
    assert.ok(fixture.firstRows >= 25)
  },
  finalize: ({ fixture, result }) => {
    result.assertions = { initiallyMountedRows: fixture.firstRows,
      templateCatalogueRequests: fixture.reads.filter(read => read.path === '/api/workflows').length,
      installationRequests: fixture.reads.filter(read => read.path === '/api/workflow-installations').length,
      displayedRunRequests: fixture.reads.filter(read => read.path.endsWith('/runs')).length,
      installationLimits: fixture.reads.filter(read => read.path === '/api/workflow-installations').map(read => read.limit) }
  },
}]
