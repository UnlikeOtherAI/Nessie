import assert from 'node:assert/strict'

export async function checkApps({ page, tap, visible, command, send, notice, base }) {
  const app = {
    aliases: [], appSource: 'nessie', categories: ['development'], connectionCount: 0, displayName: 'Proof library',
    distribution: 'remote', featured: false, id: 'proof', locked: false, managedByIntegration: false, name: 'proof',
    primaryCategory: 'development', shortDescription: 'Review proofs.', slug: 'proof-library',
    state: 'available', tags: [], toolCount: 2, trustLevel: 'verified', vendor: null, availableForNewConnections: true,
  }
  const reads = []
  const writes = []
  await page.route('**/api/v1/integrations/apps**', route => {
    const request = route.request()
    const { searchParams, pathname } = new URL(request.url())
    if (request.method() !== 'GET') {
      writes.push(pathname)
      return route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } })
    }
    if (!pathname.endsWith('/apps')) return route.fallback()
    reads.push(Object.fromEntries(searchParams))
    const installed = searchParams.get('installed') === 'true'
    return route.fulfill({ json: { data: { apps: installed ? [] : [app], installedCount: 0, totalCount: 1,
      categories: installed ? [] : [{ category: 'development', label: 'Development', count: 1 }], featured: [] } } })
  })
  await page.goto(base + '/admin/apps')
  await visible('github')
  await visible('verified-proof')
  await tap('tier', 'all')
  await visible('development-proof')
  await command('development-proof', 'action')
  await tap('filter', 'installed')
  await visible('empty')
  assert.ok(reads.some(read => read.installed === 'true'))
  await tap('filter', 'all')
  await visible('development-proof')
  const type = await command('search-0')
  await send({ ...type, value: type.value + ':' + JSON.stringify({ 'search-0': 'Proof' }) })
  await visible('result-proof')
  assert.ok(reads.some(read => read.query === 'Proof'))
  await tap('clear')
  await visible('search-1')
  await tap('add')
  await notice('discover')
  const save = await command('discover')
  await send({ ...save, value: save.value + ':' + JSON.stringify({ url: '', name: 'Sample' }) })
  await page.waitForFunction(() => window.probe.screen.sheet.items.some(row => row.id === 'url' && row.error))
  assert.deepEqual(writes, [])
  await tap('cancel')
  await page.waitForFunction(() => !window.probe.screen.sheet)
}
