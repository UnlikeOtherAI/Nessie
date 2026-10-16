import assert from 'node:assert/strict'
import { installBaselineFixture, ids, uid } from '../perf-00/baseline-fixture.mjs'
import { pageRows } from './fixture.mjs'

const at = '2026-10-16T09:00:00.000Z'
export const scenarios = [{
  id: 'perf-09-task-sets-empty-continuation', ticket: 'PERF-09', fixtureMode: 'mock-http', samples: 1, warmups: 0,
  description: 'A withheld candidate page retains Next, page-local labels and server Previous URLs',
  prepare: async ({ context }) => {
    const shell = await installBaselineFixture(context, { uoa: true })
    const reads = []
    const candidates = Array.from({ length: 27 }, (_, index) => ({ id: uid(130_000 + index),
      name: index < 25 ? 'Withheld source title' : `Visible batch ${index - 24}`,
      objective: 'Fictional verification', instructions: '', status: 'draft', processor: { provider: 'fixture', model: 'fixture' },
      source: null, output: { kind: 'journal' }, receiver: null, search: 'none', maxAttempts: 3, maxParallelRequests: 1,
      totalItems: 0, completedItems: 0, skippedItems: 0, currentItemId: null, originThreadId: null,
      originMessageId: null, outputPageId: null, deliveryStatus: 'none', reason: null, createdAt: at, statusChangedAt: at }))
    await context.route('**/api/task-sets*', route => {
      const url = new URL(route.request().url())
      if (url.pathname !== '/api/task-sets') return route.fallback()
      reads.push({ limit: Number(url.searchParams.get('limit')), direction: url.searchParams.get('direction') })
      const result = pageRows(candidates, url.searchParams)
      delete result.meta.total
      result.data = result.data.filter(row => !row.name.startsWith('Withheld'))
      return route.fulfill({ json: result })
    })
    return { shell, reads, evidence: { rowCounts: { withheldCandidates: 25, visibleSets: 2 }, selectedTeamId: ids.team,
      fixtureMode: 'mock-http', identityPath: 'uoa-shaped' } }
  },
  run: async ({ page, baseURL, fixture }) => {
    await page.goto(`${baseURL}/admin/automations?tab=batch-jobs`, { waitUntil: 'domcontentloaded' })
    await page.getByText('Results on this page: 0', { exact: true }).first().waitFor()
    const next = page.getByRole('button', { name: 'Next page', exact: true })
    const previous = page.getByRole('button', { name: 'Previous page', exact: true })
    await next.click()
    await page.getByText('Visible batch 1', { exact: true }).waitFor()
    await page.getByText('Results on this page: 2', { exact: true }).waitFor()
    assert.equal(await page.getByText('Withheld source title', { exact: true }).count(), 0)
    assert.equal(await page.getByText('26–27', { exact: true }).count(), 0)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByText('Visible batch 1', { exact: true }).waitFor()
    await previous.click()
    await page.getByText('Results on this page: 0', { exact: true }).first().waitFor()
    assert.ok(fixture.reads.some(read => read.direction === 'backward'))
    await page.goBack()
    await page.getByText('Visible batch 1', { exact: true }).waitFor()
  },
  finalize: ({ result, fixture }) => {
    assert.ok(fixture.reads.every(read => read.limit === 25))
    result.assertions = { withheldTitleAbsent: true, continuingEmptyPage: true, pageLocalLabels: true,
      serverPrevious: true, boundedReads: fixture.reads.length }
  },
}]
