import assert from 'node:assert/strict'

export async function checkPeople({ page, base, fixtures, tap, form, command, send, visible, notice }) {
  const path = base + '/admin/people'
  const userId = 'ff000000-0000-4000-8000-000000000010'
  const ruleId = 'ff000000-0000-4000-8000-000000000011'
  const person = { userId, displayName: 'Avery', email: 'avery@example.com', orgRole: 'member', teamRole: 'member',
    uoaSub: 'subject-avery', status: 'ACTIVE', teams: [] }
  const owner = { ...person, userId: fixtures.agent.id, orgRole: 'owner', uoaSub: 'subject-owner', displayName: 'Jo' }
  const org = { id: '22222222-2222-4222-8222-222222222222', name: 'Example Studio', role: 'owner',
    administration: { status: 'allowed' }, logoAttachmentId: null, nameManagedExternally: true, theme: null }
  let manage = true
  const writes = []
  const reads = []
  const reply = (route, data) => route.fulfill({ json: { data } })
  const absent = id => page.evaluate(id => {
    const { screen } = window.probe
    return !(screen.sheet ?? screen).items.some(item => item.id === id)
  }, id)
  const closed = () => page.waitForFunction(() => !window.probe.screen.sheet)
  await page.route('**/api/auth/me', route => fixtures.respond({ fulfill(options) {
    const result = options.json
    result.data.features = { ...result.data.features, automaticMembership: true }
    return route.fulfill(options)
  } }, route.request()))
  await page.route('**/api/v1/identity/organizations/current', route => reply(route, org))
  await page.route('**/api/v1/identity/teams', route => reply(route, [{
    id: fixtures.teamId, name: 'Maple', projectId: fixtures.agent.id, callProvider: 'jitsi',
    memberCount: 2, externallyManaged: org.nameManagedExternally, createdAt: '2025-01-01T00:00:00Z',
    callProviderAvailability: { google_meet: false, jitsi: true, microsoft_teams: false },
  }]))
  await page.route('**/api/v1/identity/people**', route => {
    const { pathname, searchParams } = new URL(route.request().url())
    if (pathname.endsWith('/supervision')) return reply(route, { supervised: true, ageBand: null })
    if (pathname.endsWith('/guidance')) return reply(route, { lines: [] })
    if (pathname.endsWith('/agent-hours')) return reply(route, { hours: null })
    if (pathname.endsWith('/allowed-agents')) return reply(route, { agentIds: [], supervised: true })
    reads.push(searchParams.get('team'))
    const permissions = { addMember: manage, addToTeam: manage, changeRole: manage, changeMemberRole: manage,
      teamRoleOptions: ['guest', 'member', 'admin'], orgRoleOptions: ['member', 'admin'], manageSections: manage,
      deactivateMember: manage, removeMember: manage, transferOwnership: manage }
    const items = searchParams.get('status') === 'DEACTIVATED' ? [] : [person, owner]
    return reply(route, { source: org.nameManagedExternally ? 'provider' : 'local', permissions, items })
  })
  await page.route('**/api/v1/identity/team/**', route => {
    const request = route.request()
    const { pathname, searchParams } = new URL(request.url())
    if (request.method() !== 'GET') {
      writes.push({ path: pathname, team: searchParams.get('team'), method: request.method() })
      return reply(route, { ok: true })
    }
    if (pathname.endsWith('/section-access')) return reply(route, { defaults: [], overrides: {} })
    if (pathname.endsWith('/guests')) return reply(route, { items: [{ ...person, projects: [] }],
      shareableProjects: [{ id: 'maple', name: 'Maple' }] })
    return route.fallback()
  })
  await page.route('**/api/v1/identity/supervision/guidance', route => reply(route, { lines: [] }))
  await page.route('**/api/v1/identity/organization/members/*/teams', route => reply(route, {
    items: [{ id: fixtures.teamId, name: 'Maple', hasAccess: true }], permissions: { changeTeamAccess: true },
  }))
  await page.route('**/api/v1/identity/organization/member-invitations**', route => reply(route, {
    items: [{ inviteId: 'waiting', email: 'invited@example.com', name: 'River', team: { id: 'maple', name: 'Maple' } }],
    permissions: { addMember: true },
  }))
  await page.route('**/api/v1/identity/organization/automatic-membership', route => reply(route, {
    permissions: { manageDomains: true, manageRules: true }, provisioningEnabled: true, teamOptions: [],
    domains: [{ id: 'domain-1', domain: 'example.com', status: 'verified',
      rules: [{ id: ruleId, teamName: 'Maple', manageable: true, health: 'needs_reauthorization' }] }],
  }))
  await page.goto(path + '?invite=1')
  await notice('method')
  await tap('method', 'workspace')
  await form('email', { name: '', email: 'invalid' })
  await tap('send')
  await page.waitForFunction(() => window.probe.screen.sheet.items.find(row => row.id === 'email')?.error)
  await tap('cancel')
  await closed()
  await tap('member-subject-owner')
  await notice('owner')
  for (const id of ['remove', 'activation', 'supervise']) assert.ok(await absent(id))
  await tap('exit-panel')
  await tap('member-subject-avery')
  await notice('role')
  assert.deepEqual(await page.evaluate(() => window.probe.screen.sheet.items.find(row => row.id === 'role')
    .choices.map(c => c.id)), ['member', 'admin'])
  await tap('supervise')
  await notice('read')
  await notice('hours')
  await tap('exit-panel')
  await tap('remove')
  const stale = await command('confirm')
  await tap('cancel')
  await send(stale)
  await tap('exit-panel')
  await tap('tabs', 'pending')
  await tap('invite-waiting')
  await tap('revoke')
  await notice('confirm')
  await tap('cancel')
  await tap('cancel')
  await closed()
  await tap('tabs', 'guests')
  await tap('guest-subject-avery', 'projects')
  await tap('project-maple')
  await tap('cancel')
  await tap('invite')
  await notice('guestEmail')
  await tap('cancel')
  await tap('tabs', 'organisation')
  await tap('member-subject-avery')
  await notice('team-' + fixtures.teamId)
  await tap('transfer')
  await notice('warning')
  await tap('cancel')
  assert.ok(reads.includes(null) && reads.includes(fixtures.teamId))
  assert.ok(reads.every(id => id === null || id === fixtures.teamId))
  await page.goto(path + '?tab=automatic&automaticMembershipRule=' + ruleId)
  await visible('repair-' + ruleId)
  await tap('domain-1-active')
  await notice('confirm')
  await tap('cancel')
  await tap('enabled')
  await notice('confirm')
  await tap('cancel')
  manage = false
  org.administration.status = 'denied'
  await page.goto(path + '?invite=1')
  await visible('member-subject-avery')
  assert.ok(await absent('invite'))
  assert.ok(await absent('sections'))
  assert.equal(await page.evaluate(() => window.probe.screen.items.find(row => row.id === 'tabs')
    .choices.some(choice => choice.id === 'organisation')), false)
  await tap('member-subject-avery')
  await notice('role')
  assert.ok(await absent('remove'))
  assert.ok(await absent('activation'))
  manage = true
  org.nameManagedExternally = false
  await page.goto(path)
  await visible('person-' + userId)
  await tap('inactive')
  await visible('empty')
  await tap('tabs', 'organisation')
  await tap('add-member')
  await notice('password')
  await form('create', { displayName: 'Example', email: 'invalid', password: 'fixture-short'.slice(0, 4) })
  await page.waitForFunction(() => window.probe.screen.sheet.items.find(row => row.id === 'password')?.error)
  assert.equal(await page.evaluate(() => Object.hasOwn(window.probe.screen.sheet.items
    .find(row => row.id === 'password'), 'value')), false)
  await tap('cancel')
  await tap('person-' + userId)
  await tap('transfer')
  await notice('warning')
  await tap('cancel')
  assert.deepEqual(writes, [])
}
