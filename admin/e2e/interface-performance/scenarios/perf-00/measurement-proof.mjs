import assert from 'node:assert/strict'

export const scenarios = [{
  id: 'perf-00-measurement-proof', ticket: 'PERF-00', fixtureMode: 'mock-http',
  samples: 1, warmups: 0,
  description: 'Instrument self-check: duplicate, canceled and delayed required requests',
  prepare: async ({ context }) => {
    await context.route('**/interface-performance-proof', (route) => route.fulfill({
      contentType: 'text/html', body: '<!doctype html><div id="ready">Loading required content</div>',
    }))
    await context.route('**/api/interface-performance-proof/**', async (route) => {
      const path = new URL(route.request().url()).pathname
      if (path.endsWith('/required')) await new Promise((resolve) => setTimeout(resolve, 200))
      if (path.endsWith('/canceled')) await new Promise((resolve) => setTimeout(resolve, 300))
      await route.fulfill({ json: { data: 'synthetic' } }).catch(() => {})
    })
    return { minimumRequiredMs: 200 }
  },
  run: async ({ page, baseURL }) => {
    await page.goto(`${baseURL}/interface-performance-proof`, { waitUntil: 'domcontentloaded' })
    await page.evaluate(async () => {
      const controller = new AbortController()
      const abandoned = fetch('/api/interface-performance-proof/canceled', {
        signal: controller.signal,
      }).catch(() => {})
      const required = fetch('/api/interface-performance-proof/required')
      await Promise.all([fetch('/api/interface-performance-proof/duplicate'),
        fetch('/api/interface-performance-proof/duplicate')])
      await new Promise((resolve) => setTimeout(resolve, 50))
      controller.abort()
      await abandoned
      await required
      document.querySelector('#ready').textContent = 'Required content is usable'
    })
    await page.getByText('Required content is usable', { exact: true }).waitFor()
  },
  finalize: ({ result, fixture }) => {
    assert.ok(result.readyMs >= fixture.minimumRequiredMs, 'Delayed required content determines readiness')
    const duplicates = result.requestRecords.filter((row) => row.url.endsWith('/duplicate'))
    assert.equal(duplicates.length, 2, 'Both repeated request starts are counted')
    assert.equal(result.requestRecords.find((row) => row.url.endsWith('/canceled'))?.state, 'failed',
      'The canceled request remains visible as a failed attempt')
    result.assertions = { duplicateAttempts: 2, canceledAttempts: 1, requiredDelayMs: fixture.minimumRequiredMs }
  },
}]
