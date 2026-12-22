import assert from 'node:assert/strict'

export async function checkFinance({ page, base, fixtures, tap, send, command, form, visible, notice }) {
  const path = base + '/admin/finance'
  const version = '2026-12-20.v2'
  const hash = 'f'.repeat(64)
  const today = '2026-12-21'
  const id = n => 'a8cc2100-0000-4000-8333-' + String(n).padStart(12, '0')
  const acceptedAt = today + 'T12:00:00Z'
  const writes = []
  const reads = []
  let accepted = false
  let mismatch = false
  const item = key => page.evaluate(key => {
    const { screen } = window.probe
    return (screen.sheet ?? screen).items.find(row => row.id === key)
  }, key)
  const waitValue = (key, value) => page.waitForFunction(({ key, value }) => {
    const { screen } = window.probe
    return (screen.sheet ?? screen).items.find(row => row.id === key)?.value === value
  }, { key, value })
  const closed = () => page.waitForFunction(() => !window.probe.screen.sheet)
  await page.route('**/api/v1/finance/**', route => {
    const request = route.request()
    const url = new URL(request.url())
    const key = url.pathname.slice('/api/v1/finance/'.length)
    const scope = { organizationId: fixtures.organizationId, teamId: fixtures.teamId }
    const reply = data => route.fulfill({ json: { data } })
    if (request.method() !== 'GET') {
      writes.push([key, request.postDataJSON()])
      return route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } })
    }
    if (key === 'terms/status') return reply({ accepted, currentVersion: version, termsContentSha256: hash,
      acceptedVersion: accepted ? version : null, acceptedAt: accepted ? acceptedAt : null,
      acceptanceId: accepted ? id(1) : null, acceptanceDigestSha256: accepted ? hash : null,
      document: { version, language: 'en', effectiveDate: today, contentSha256: hash, topSummary: 'Test terms',
        clauses: [{ id: 'final', heading: 'Last section', body: 'Read this section.', jurisdiction: 'general' }] } })
    reads.push(key)
    if (key === 'entities') return reply({ ...scope, entities: [], defaultEntityId: null })
    if (key === 'bank-connections') return reply({ ...scope, teamId: mismatch ? id(99) : scope.teamId,
      providers: [{ id: 'finapi', environment: 'sandbox' }], canLink: true, canDisconnect: true,
      connections: [{ id: id(2), status: 'connected', institution: mismatch ? 'OUTSIDE THE TEAM' : 'Fixture bank',
        provider: 'finapi', own: true, environment: 'sandbox', refreshedAt: acceptedAt,
        snapshot: { accounts: [{ name: 'Studio', mask: '456', current: '120.00', currency: 'GBP' }],
          transactionsReady: true, transactions: [{ account: 'Studio', date: today, description: 'Paper',
            amount: '-25.00', currency: 'GBP', pending: false }] } }] })
    if (key === 'bank-connections/directory') return reply({ ...scope, countries: ['GB'], hasMore: false,
      banks: url.searchParams.has('country') ? [{ id: '1', name: 'Sample', country: 'GB', logo: null, test: true }] : [] })
    if (key === 'access') return reply({ teamId: scope.teamId, roles: ['reader'],
      members: [{ userId: id(3), displayName: 'Jamie', role: 'bookkeeper' }] })
    if (key === 'access/payroll') return reply({ ...scope, available: ['approver'], departments: [{ id: id(4),
      name: 'Studio' }], members: [{ userId: id(3), displayName: 'Jamie', assignment: { roles: [], departmentIds: null } }] })
    if (key === 'payroll/setup') return reply({ ...scope, today, canEdit: true, revision: 1, employers: [],
      settings: { secondApprover: true, differencePercent: 10, regularItems: [] }, versions: [] })
    if (key === 'cash/labels') return reply({ ...scope, write: true, labels: [] })
    if (key === 'cash/preferences') return reply({ ...scope, settingsRevision: 1, canEdit: false, page: 1, total: 0,
      rates: [], settings: { currency: 'GBP', timezone: 'UTC', yearStartMonth: 1, yearStartDay: 1 } })
    if (key === 'general-ledger') return reply({ ...scope, today, canWrite: true, canClose: false, book: null, accounts: [] })
    if (key === 'native/context') return reply({ ...scope, contractVersion: 1, ledger: null, effects: 'unavailable',
      customerAvailability: 'not_asserted', admittedActions: ['view', 'admin'].map(action => ({
        resourceType: 'finance_issuer', action,
      })) })
    if (key === 'native/issuer/proposals') return reply([])
    return route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } })
  })
  await page.goto(path, { waitUntil: 'domcontentloaded' })
  await visible('clause-final')
  assert.ok(!(await item('accept')).run)
  const checks = ['notFinancialService', 'userResponsibleForVerificationAndFiling',
    'aiMakesMistakesHumanReviewRequired', 'liabilityLimitsAccepted']
  for (const key of checks) {
    await tap(key)
    await page.waitForFunction(key => window.probe.screen.items.find(item => item.id === key)?.checked, key)
  }
  assert.ok(!(await item('accept')).run)
  await tap('end-' + hash)
  await tap('accept')
  await visible('error')
  assert.deepEqual(reads, [])
  assert.equal(writes[0][0], 'terms/accept')
  assert.equal(writes[0][1].termsContentSha256, hash)
  assert.deepEqual(writes[0][1].acknowledgements, Object.fromEntries(checks.map(key => [key, true])))
  accepted = true
  mismatch = true
  await page.goto(path)
  await visible('retry')
  assert.ok(!await page.evaluate(() => JSON.stringify(window.probe.screen).includes('OUTSIDE THE TEAM')))
  mismatch = false
  await tap('retry')
  await tap(id(2))
  await tap('activity')
  await notice('payment-0')
  await tap('disconnect')
  await notice('confirm')
  const stale = await command('disconnect')
  await tap('cancel')
  await page.waitForFunction(() => !window.probe.screen.sheet.items.some(row => row.id === 'confirm'))
  await send(stale)
  await page.goto(path)
  await tap('add')
  await tap('region-GB')
  await notice('bank-1')
  await page.goto(path + '?section=entities')
  await tap('new')
  await tap('save')
  await page.waitForFunction(() => window.probe.screen.sheet.items.some(row => row.id === 'name' && row.error))
  await tap('country', 'CZ')
  await waitValue('currency-CZ', 'CZK')
  await tap('cancel')
  await closed()
  await tap('section', 'access')
  await tap('person', id(3))
  await visible('current')
  assert.ok(!(await item('save')))
  await tap('payroll-person', id(3))
  await tap('role-approver')
  await visible('department-' + id(4))
  assert.ok(!(await item('role-manager')).run)
  await tap('section', 'payroll')
  await tap('add')
  await form('item-0-0', { 'item-0-0': 'Supplies' })
  await waitValue('item-0-0', 'Supplies')
  await tap('section', 'employers')
  await tap('new')
  await tap('country', 'GB')
  await tap('save')
  await form('legalName', { legalName: 'Studio' })
  await tap('save')
  await tap('frequency', 'weekly')
  await page.waitForFunction(() => window.probe.screen.items.find(i => i.id === 'day')?.choices.length === 7)
  await tap('section', 'reporting')
  await visible('save-conversion')
  assert.ok(!(await item('save-settings')) && !(await item('add')))
  await tap('section', 'ledger')
  await tap('save')
  await visible('notice')
  await tap('section', 'labels')
  await tap('new-category')
  await tap('label-kind', 'income')
  await tap('cancel')
  await closed()
  await tap('section', 'issuer')
  await tap('issuer-tab', 'tax')
  await tap('issuer-tab', 'appearance')
  await tap('preview')
  await notice('pdf')
  await notice('total')
  assert.equal(writes.length, 1)
}
