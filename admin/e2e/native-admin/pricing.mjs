import assert from 'node:assert/strict'

export async function checkPricing({ page, tap, command, send, visible, notice, base, fixtures }) {
  const url = base + '/admin/advanced/pricing'
  const published = { profileId: 'published', provider: 'example', modelPattern: '*', source: 'provider_default',
    currency: 'USD', inputPerMillion: 3, outputPerMillion: 8, cacheReadPerMillion: null, cacheWritePerMillion: null,
    cachedInputPerMillion: null, cachedOutputPerMillion: null, effectiveFrom: '2026-12-01T00:00:00Z', effectiveTo: null }
  let rows = [published]
  const writes = []
  let reads = 0
  await page.route('**/api/v1/billing-platform/ledger/tokens/pricing**', route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (request.method() === 'GET') {
      reads++
      return route.fulfill({ json: { data: rows,
        meta: { total: rows.length, hasMore: false, nextCursor: null, prevCursor: null } } })
    }
    writes.push([path.split('/').at(-1), request.postData() ? request.postDataJSON() : null])
    if (request.method() === 'DELETE') {
      rows = []
      return route.fulfill({ status: 204 })
    }
    if (path.endsWith('/sync')) {
      rows = [published]
      const data = { publishedModels: 1, added: 1, updated: 0, ownerPriced: 0, repricedEvents: 0 }
      return route.fulfill({ json: { data } })
    }
    rows = [{ ...published, ...request.postDataJSON(), profileId: 'custom' }]
    return route.fulfill({ json: { data: rows[0] } })
  })
  fixtures.access.operator = false
  await page.goto(url)
  await visible('denied')
  assert.equal(reads, 0)
  fixtures.access.operator = true
  await page.goto(url)
  await tap('price-0', 'override')
  await notice('save')
  const submit = async input => {
    const action = await command('save')
    await send({ ...action, value: action.value + ':' + JSON.stringify({
      provider: 'example', modelPattern: '*', input, output: '8', cacheRead: '', cacheWrite: '',
    }) })
  }
  await submit('-2')
  await page.waitForFunction(() => window.probe.screen.sheet.items.some(row => row.id === 'input' && row.error))
  assert.deepEqual(writes, [])
  await submit('2.5')
  await tap('price-0', 'delete')
  assert.equal(writes[0][1].inputPerMillion, 2.5)
  assert.equal(writes[0][1].cacheReadPerMillion, null)
  await tap('cancel')
  await tap('price-0', 'delete')
  assert.equal(writes.length, 1)
  await tap('confirm')
  await visible('published')
  assert.deepEqual(writes.map(row => row[0]), ['pricing', 'custom', 'sync'])
}
