import assert from 'node:assert/strict'

export async function checkPhoneNumbers({ page, tap, visible, command, form: submit, notice, base, fixtures }) {
  const path = base + '/admin/phone-numbers'
  const id = '10101010-5555-4000-8000-010101010101'
  const application = {
    id, country: 'GB', businessId: id, revision: 4, numberType: 'mobile', status: 'reviewing',
    fields: {}, documentIds: [], requirements: [], issues: [], submittedAt: null, numberId: null,
    updatedAt: '2026-12-21T10:00:00Z', validUntil: null, history: [],
    verification: { state: 'not-required', mode: 'manual', url: null, qrImage: null, expiresAt: null, provider: '', detail: '' },
  }
  const business = { id, revision: 1, name: 'Studio', country: 'GB', registration: '', address: '', city: '',
    postalCode: '', website: '', representative: '', email: '', addresses: [], documents: [], archived: false }
  const directory = { businesses: [business], applications: [application], numbers: [], teams: [] }
  const months = []
  const writes = []
  let reads = 0
  await page.route('**/api/v1/comms/sms-administration/status', route => route.fulfill({ json: { data: {
    configured: true, quotation: 'available', hostedIdentity: 'unavailable', geoPermissionManagement: 'console',
  } } }))
  await page.route('**/api/v1/comms/sms-administration/directory', route => {
    reads++
    return route.fulfill({ json: { data: directory } })
  })
  await page.route('**/api/v1/comms/voice/telephone/usage?*', route => {
    const month = new URL(route.request().url()).searchParams.get('month')
    months.push(month)
    return route.fulfill({ json: { month, people: [] } })
  })
  await page.route('**/api/v1/comms/sms-administration/applications/*/cancel', route => {
    writes.push(route.request().postDataJSON())
    application.status = 'cancelled'
    return route.fulfill({ json: { data: { id } } })
  })
  fixtures.supervision.admin = false
  await page.goto(path)
  await visible('denied')
  assert.equal(reads, 0)
  fixtures.supervision.admin = true
  await page.goto(path + '?tab=calls')
  await visible('empty')
  assert.ok(months.length)
  assert.equal(reads, 0)
  const next = await page.evaluate(() => window.probe.screen.items.find(row => row.id === 'month').choices[13].id)
  await tap('month', next)
  await page.waitForFunction(next => window.probe.screen.items.some(row => row.id === 'month' && row.selected === next)
    && window.probe.screen.items.some(row => row.id === 'empty'), next)
  assert.equal(months.at(-1), next)
  await tap('tab', 'applications')
  await tap('application-0')
  await visible('submitted')
  await tap('steps', 'review')
  await visible('review')
  await tap('cancel')
  await notice('warning')
  await tap('keep')
  assert.deepEqual(writes, [])
  await page.goto(path + '?tab=applications')
  await tap('application-0', 'cancel')
  await notice('warning')
  await tap('keep')
  await command('application-0', 'cancel')
  assert.deepEqual(writes, [])
  await tap('application-0', 'cancel')
  await tap('confirm')
  await page.waitForFunction(() => !window.probe.screen.sheet
    && window.probe.screen.items.some(row => row.id === 'application-0' && !row.choices))
  assert.deepEqual(writes, [{ revision: 4 }])
  const team = fixtures.teamId
  assert.ok(team && team !== id)
  const number = { id, revision: 2, number: '+442079460018', name: 'Studio', description: '',
    country: 'GB', businessId: id, businessName: 'Maple', applicationId: id, teamId: team,
    teamName: 'Delivery', agentId: null, agentName: null, automaticReplies: false,
    voiceAllowed: true, status: 'active', monthlyQuote: null, routingReady: true, registrationReady: true,
    serviceName: '', serviceNumbers: [], smartEncoding: false, validityPeriod: 30, destinations: [],
    canManage: true, operation: null }
  directory.numbers.push(number)
  directory.teams.push({ id: team, name: number.teamName })
  await page.route('**/api/v1/identity/team/members?*', route => route.fulfill({
    json: { data: { items: [], nextCursor: null } },
  }))
  const teams = []
  await page.route('**/api/v1/comms/sms-administration/teams/*', route => {
    teams.push(new URL(route.request().url()).pathname.split('/').at(-1))
    return route.fulfill({ json: { data: directory } })
  })
  const root = '**/api/v1/comms/sms-administration/'
  await page.route(root + 'teams/*/numbers/*/agent-candidates', route =>
    route.fulfill({ json: { data: { agents: [] } } }))
  await page.route('**/api/v1/comms/voice/telephone/calls', route => route.fulfill({ json: { calls: [] } }))
  await page.route(root + 'numbers/*/settings', route => {
    const body = route.request().postDataJSON()
    writes.push(body)
    Object.assign(number, body, { revision: number.revision + 1 })
    return route.fulfill({ json: { data: { id } } })
  })
  await page.route(root + 'teams/*/numbers/*/prepaid', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: {
      data: { incoming: 'active', outgoing: 'unavailable', reservedCredits: '3' },
    } })
    writes.push(route.request().postDataJSON())
    return route.fulfill({ json: { data: { id } } })
  })
  await checkWizard({ page, tap, visible, path, application, id })
  await page.route('**/api/v1/identity/teams', route => route.fulfill({ json: { data: [team, id].map(key => ({
    id: key, name: key === team ? 'Delivery' : 'Other team', projectId: fixtures.agent.id, callProvider: 'jitsi',
    memberCount: 2, externallyManaged: true, createdAt: '2025-01-01T00:00:00Z',
    callProviderAvailability: { google_meet: false, jitsi: true, microsoft_teams: false },
  })) } }))
  await page.goto(base + '/admin/teams/' + id + '?tab=overrides')
  await visible('switch')
  await tap('tab', 'phoneNumbers')
  await page.waitForFunction(() => window.probe.screen.items.some(row => row.id === 'tab' && row.selected === 'phoneNumbers'))
  assert.deepEqual(teams, [])
  const teamPath = selected => base + '/admin/teams/' + selected + '/phone-numbers/' + id
  await page.goto(teamPath(id))
  await visible('denied')
  assert.deepEqual(teams, [])
  await page.goto(path + '/' + id)
  await tap('release')
  await notice('warning')
  await tap('cancel')
  await tap('edit')
  await submit('name-0', { 'name-0': 'Proofs', 'description-0': '' })
  await page.waitForFunction(() => window.probe.screen.title === 'Proofs')
  assert.deepEqual(writes.at(-1), { name: 'Proofs', description: '', teamId: team, revision: 2 })
  await tap('done')
  await page.goto(base + '/admin/teams/' + team + '?tab=phoneNumbers')
  await tap(id)
  await visible('no-calls')
  await submit('reserve', { 'credits-0': '0' })
  await page.waitForFunction(() => window.probe.screen.items.some(row => row.id === 'credits-0' && row.error))
  assert.equal(writes.length, 2)
  await submit('reserve', { 'credits-0': '2.5' })
  await visible('reserved')
  assert.equal(writes.at(-1).reserveCredits, '2.5')
  assert.equal(writes.at(-1).authorizeAgent, false)
  assert.equal(writes.at(-1).revision, 3)
  assert.deepEqual([...new Set(teams)], [team])
}

async function checkWizard({ page, tap, visible, path, application, id }) {
  const root = '**/api/v1/comms/sms-administration/'
  const country = { country: 'GB', name: 'United Kingdom', state: 'ready', reason: '', numberType: 'mobile',
    source: 'https://example.invalid/requirements', checkedAt: application.updatedAt, addressPolicy: 'worldwide',
    applicationId: id, requirements: [] }
  const numbers = ['+447700900111', '+447700900222'].map(number => ({ number, country: 'GB', numberType: 'mobile',
    mobile: true, sms: true, voice: true, addressRequirements: 'none' }))
  const monthlyQuote = { id: 'price', amount: '4.50', currency: 'GBP', expiresAt: '2099-01-01T00:00:00Z',
    organizationId: id, country: 'GB', numberType: 'mobile', direction: 'monthly', carrier: null, mcc: null, mnc: null }
  const reply = data => route => {
    assert.equal(route.request().method(), 'GET')
    return route.fulfill({ json: { data } })
  }
  await page.route(root + 'countries', reply([country]))
  await page.route(root + 'countries/GB/choices', reply({ country: 'GB', incomplete: false,
    types: [{ numberType: 'mobile', sms: true, voice: true, addressPolicy: 'worldwide' }] }))
  await page.route(root + 'countries/GB/numbers', reply({ numbers, incomplete: false }))
  await page.route(root + 'countries/GB?*', reply(country))
  await page.route(root + 'applications/*/inventory?*', reply({ numbers, monthlyQuote,
    quotation: 'available', messageQuotes: [] }))
  const previous = application.status
  application.status = 'approved'
  await page.goto(path + '/new')
  await tap('country')
  await tap('GB')
  await visible('eligibility')
  await tap('next')
  await visible('purchase')
  const price = () => page.evaluate(() => window.probe.screen.items.find(item => item.id === 'purchase')?.label)
  const single = await price()
  await tap('select-' + numbers[1].number)
  await visible('name-' + numbers[1].number)
  assert.notEqual(await price(), single)
  await tap('select-' + numbers[0].number)
  await page.waitForFunction(number => !window.probe.screen.items.some(item => item.id === 'name-' + number),
    numbers[0].number)
  await tap('select-' + numbers[1].number)
  await page.waitForFunction(() => window.probe.screen.items.some(row => row.id === 'purchase' && row.disabled))
  application.status = previous
}
