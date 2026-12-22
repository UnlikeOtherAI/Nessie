import assert from 'node:assert/strict'

export async function checkModels({ page, base, fixtures, tap, visible, notice }) {
  const address = base + '/admin/models'
  const reply = (route, data) => route.fulfill({ json: { data } })
  const model = { tier: 'high', provider: 'studio', model: 'proof', effort: 'high', displayName: 'Proof',
    providerDisplayName: 'Studio', estimate: null }
  const levelAccess = Object.fromEntries(['low', 'medium', 'high', 'xhigh', 'max', 'ultra'].map(t => [t, 'everyone']))
  const agentsOnLevel = Object.fromEntries(Object.keys(levelAccess).map(t => [t, t === 'high' ? 2 : 0]))
  const policy = { scope: 'team', organisation: { value: 'global', chosen: true, required: false, levelAccess },
    team: { value: null, effective: 'global', source: 'organisation_default', levelAccess: {},
      effectiveLevelAccess: levelAccess },
    ladders: { global: [model], eu: [{ ...model, displayName: 'Proof EU' }], us: [] },
    surchargePercent: { global: 0, eu: 10, us: 10 }, referenceCredits: null,
    impact: { teamsElsewhere: 1, teamsStricterLevels: 0, teamsWithOwnPlace: 1, agentsOnLevel },
    teamAgentsOnLevel: agentsOnLevel, canEdit: { team: true, organisation: true } }
  const reads = []
  const writes = []
  let reader = false
  await page.route('**/api/v1/identity/teams', route => reply(route, [{
    id: fixtures.teamId, name: 'Maple', projectId: fixtures.agent.id, callProvider: 'jitsi',
    memberCount: 2, externallyManaged: true, createdAt: '2025-01-01T00:00:00Z',
    callProviderAvailability: { google_meet: false, jitsi: true, microsoft_teams: false },
  }]))
  await page.route('**/api/v1/inference/residency**', route => {
    const request = route.request()
    if (request.method() === 'GET') {
      const { searchParams } = new URL(request.url())
      reads.push(searchParams.get('teamId'))
      if (reader) return route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN', message: 'Forbidden' } } })
      return reply(route, { ...policy, teamId: fixtures.teamId })
    }
    const body = request.postDataJSON()
    writes.push(body)
    if ('required' in body) {
      policy.organisation.required = body.required
      Object.assign(policy.team, { effective: 'global', source: 'organisation_required' })
    } else Object.assign(policy.team, { value: body.value, effective: body.value, source: 'team' })
    return reply(route, {})
  })
  await page.route('**/api/v1/inference/tiers', route => reply(route, {
    tiers: [{ ...model, access: 'admins', selectable: false }], residency: 'global',
    residencySource: 'organisation_required', surchargePercent: 0, referenceCredits: null,
  }))
  const row = id => page.evaluate(id => window.probe.screen.items.find(row => row.id === id), id)
  await page.goto(address + '?tab=audio')
  await visible('dictation')
  assert.deepEqual(reads, [])
  await tap('tabs', 'models')
  await visible('team')
  assert.deepEqual((await row('team')).choices.map(item => item.id).sort(), ['eu', 'follow', 'global'])
  await tap('team', 'eu')
  await notice('confirm')
  await tap('cancel')
  assert.deepEqual(writes, [])
  await tap('team', 'eu')
  await tap('confirm')
  await page.waitForFunction(() => window.probe.screen.items.some(row => row.id === 'team' && row.selected === 'eu'))
  assert.deepEqual(writes[0], { scope: 'team', value: 'eu', teamId: fixtures.teamId })
  await tap('required')
  await tap('confirm')
  await visible('effective')
  assert.equal(await row('team-high'), undefined)
  assert.deepEqual(writes[1], { required: true })
  assert.deepEqual([...new Set(reads)], [fixtures.teamId])
  reader = true
  await page.goto(address)
  await visible('contact')
  await visible('high')
  assert.equal(await row('org-high'), undefined)
  assert.equal(await row('team-high'), undefined)
  assert.equal(await row('required'), undefined)
  assert.equal(writes.length, 2)
}
