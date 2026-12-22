import assert from 'node:assert/strict'

export const planSettings = () => ({
  value: { ladders: { global: [], us: [], eu: [] }, referenceCredits: 1000, creditsPerUsd: null },
  saved: false, preview: { global: [], us: [], eu: [] }, deploymentDefault: null,
  choices: [{ provider: 'studio', model: 'proof', displayName: 'Proof', providerDisplayName: 'Studio',
    hostingRegion: null }], catalogueError: null,
})

export async function checkModelProfiles({ page, fixtures, visible, notice, tap, base }) {
  const address = base + '/admin/advanced/model-profiles'
  const root = '/api/v1/inference/'
  const id = '44444444-4444-4444-8444-444444444444'
  const writes = []
  let reads = 0
  const stages = ['draft', 'proof'].map(model => ({ id: model, provider: 'studio', model, role: 'executor' }))
  const profiles = [{ id, label: 'Editing', lifecycleStatus: 'approved', enabled: true, mode: 'pipeline',
    routeGraph: { stages } }]
  const reply = (route, data) => route.fulfill({ json: { data } })
  await page.route('**' + root + '**', route => {
    const request = route.request()
    const part = new URL(request.url()).pathname.slice(root.length)
    if (request.method() === 'GET') {
      reads++
      return reply(route, part === 'tier-plan' ? planSettings() : profiles)
    }
    const body = request.postDataJSON()
    writes.push(body)
    if (request.method() === 'PATCH') {
      Object.assign(profiles[0], body)
      return reply(route, profiles[0])
    }
    const profile = { ...body, id: 'created', lifecycleStatus: 'approved' }
    profiles.push(profile)
    return reply(route, profile)
  })
  fixtures.access.operator = false
  await page.goto(address)
  await visible('denied')
  assert.equal(reads, 0)
  fixtures.access.operator = true
  await page.goto(address)
  await tap(id)
  await notice('fixed')
  await tap('offer')
  await page.waitForFunction(() => window.probe.screen.sheet.items.some(row => row.id === 'status' && row.label === 'Saved'))
  assert.equal(writes[0].enabled, false)
  assert.equal('routeGraph' in writes[0], false)
  await tap('close')
  await tap('review')
  await notice('models')
  assert.equal(await page.evaluate(() => window.probe.screen.sheet.items.find(row => row.id === 'create').disabled), true)
  await tap('models', JSON.stringify(['proof', 'studio']))
  await tap('create')
  await visible('created')
  assert.equal(writes[1].routeGraph.stages[0].model, 'proof')
  assert.equal(writes[1].routeGraph.stages[0].provider, 'studio')
  assert.ok(writes[1].guidance)
}
