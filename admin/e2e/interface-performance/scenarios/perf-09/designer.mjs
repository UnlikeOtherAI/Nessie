import assert from 'node:assert/strict'
import { installBaselineFixture, ids, uid } from '../perf-00/baseline-fixture.mjs'
import { pageRows } from './fixture.mjs'

const at = '2026-10-16T09:00:00.000Z'
const templateId = uid(140_000), runId = uid(140_001)
export const scenarios = [{
  id: 'perf-09-designer-reuses-existing-installation', ticket: 'PERF-09', fixtureMode: 'mock-http', samples: 1, warmups: 0,
  description: 'Test run reuses the saved template installation after the former 100-row boundary',
  prepare: async ({ context }) => {
    const shell = await installBaselineFixture(context, { uoa: true })
    let template = { id: templateId, organizationId: ids.org, name: 'Pagination lookup', version: 1,
      graph: { steps: [{ id: 'value', type: 'transform', title: 'Return a value', input: { expression: '`true`' } }] },
      triggers: [], bindingSchema: {}, variableSchema: {}, requiredEnvironmentTemplateIds: [],
      createdByActorType: 'user', createdByActorId: ids.user, createdAt: at, updatedAt: at }
    const installations = Array.from({ length: 137 }, (_, index) => ({ id: uid(141_000 + index),
      workflowTemplateId: templateId, workflowTemplateName: template.name, workflowTemplateVersion: 1,
      organizationId: ids.org, channelId: null, teamId: ids.team, active: index === 136, status: 'active',
      createdAt: at, updatedAt: at, resolvedBindings: {}, config: {}, concurrency: {},
      createdByActorType: 'user', createdByActorId: ids.user }))
    const lookups = [], started = []
    let creates = 0, malformedField = null
    const run = { id: runId, installationId: installations.at(-1).id, organizationId: ids.org, status: 'running',
      input: {}, output: {}, summary: null, errorMessage: null, createdAt: at, updatedAt: at,
      startedByActorType: 'user', startedByActorId: ids.user }
    await context.route(/\/api\/workflow[^?]*(?:\?.*)?$/, (route, request) => {
      const url = new URL(request.url())
      if (url.pathname === `/api/workflows/${templateId}`) {
        if (request.method() === 'PUT') template = { ...template, ...request.postDataJSON(), version: template.version + 1 }
        return route.fulfill({ json: { data: template } })
      }
      if (url.pathname.endsWith('/step-samples')) return route.fulfill({ json: { data: {
        templateVersion: template.version, workflowInstallationId: run.installationId,
        workflowRunId: runId, capturedAt: at, steps: {},
      } } })
      if (url.pathname === '/api/workflow-installations') {
        lookups.push({ template: url.searchParams.get('workflowTemplateId'), limit: Number(url.searchParams.get('limit')) })
        if (malformedField && url.searchParams.get('workflowTemplateId') === templateId) {
          const malformed = { ...installations.at(-1) }
          delete malformed[malformedField]
          return route.fulfill({ json: { data: [malformed],
            meta: { hasMore: false, nextCursor: null, prevCursor: null } } })
        }
        return route.fulfill({ json: pageRows(installations, url.searchParams) })
      }
      if (url.pathname.endsWith('/install')) {
        creates++
        return route.fulfill({ json: { data: { ...installations[0], id: uid(149_999) } } })
      }
      if (url.pathname.endsWith('/run')) {
        started.push(url.pathname.split('/').at(-2))
        return route.fulfill({ json: { data: run } })
      }
      if (url.pathname === `/api/workflow-runs/${runId}`) return route.fulfill({ json: { data: { run, steps: [] } } })
      return route.fallback()
    })
    return { shell, lookups, started, get creates() { return creates },
      set malformedField(value) { malformedField = value },
      expectedInstallationId: installations.at(-1).id,
      evidence: { rowCounts: { matchingInstallations: 137 }, selectedTeamId: ids.team, lookupRequests: lookups,
        fixtureMode: 'mock-http', identityPath: 'uoa-shaped' } }
  },
  run: async ({ page, baseURL, fixture, viewport }) => {
    await page.goto(`${baseURL}/admin/automations/workflows/designer/${templateId}`, { waitUntil: 'domcontentloaded' })
    if (viewport === 'phone') {
      await page.getByText('The workflow designer needs a larger screen. Open this workflow on a tablet or a computer.',
        { exact: true }).waitFor()
      assert.equal(await page.getByTestId('workflow-canvas').count(), 0)
      fixture.phoneUnavailable = true
      return
    }
    await page.getByTestId('workflow-canvas').waitFor()
    await Promise.all([
      page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/run') && response.status() === 200),
      page.getByRole('button', { name: 'Test run', exact: true }).click(),
    ])
    assert.equal(fixture.creates, 0)
    assert.deepEqual(fixture.started, [fixture.expectedInstallationId])
    const testLookups = fixture.lookups.filter(read => read.template === templateId)
    assert.equal(testLookups.length, 2, JSON.stringify(fixture.lookups))
    assert.ok(testLookups.every(read => read.limit === 100))
    assert.ok(fixture.lookups.every(read => read.limit === 100))
    for (const missing of ['active', 'workflowTemplateId']) {
      fixture.malformedField = missing
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.getByTestId('workflow-canvas').waitFor()
      await page.getByRole('button', { name: 'Test run', exact: true }).click()
      await page.locator('.notification-toast').getByText('Failed to start test run.', { exact: true }).waitFor()
      assert.equal(fixture.creates, 0, `missing ${missing} must not become evidence of absence`)
      assert.deepEqual(fixture.started, [fixture.expectedInstallationId], 'malformed inventory starts no new run')
    }
    fixture.malformedControls = 2
  },
  finalize: ({ result, fixture }) => {
    result.assertions = fixture.phoneUnavailable ? { existingPhoneScreenPreserved: true }
      : { reusedInstallationBeyond100: true, installationCreates: fixture.creates,
          rejectedMalformedItemsBeforeWrites: fixture.malformedControls,
          boundedTestLookups: fixture.lookups.filter(read => read.template === templateId).length,
          otherInventoryLookups: fixture.lookups.filter(read => read.template !== templateId).length }
  },
}]
