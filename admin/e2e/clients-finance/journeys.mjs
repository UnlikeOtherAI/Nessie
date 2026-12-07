import assert from 'node:assert/strict'

export const chooseSection = async (page, name) => {
  const tab = page.getByRole('tab', { name, exact: true })
  await tab.or(page.getByRole('button', { name: 'Record sections', exact: true })).waitFor()
  if (await tab.isVisible()) return tab.click()
  await page.getByRole('button', { name: 'Record sections', exact: true }).click()
  await page.getByRole('option', { name, exact: true }).click()
}
const client = page => page.locator('[data-client-finance-context]:visible')
const unavailable = page => page.getByText('Finance records could not be read. Try again.', { exact: true })
export const mainJourney = async ({ page, fixture, adminUrl, take }) => {
  await page.goto(adminUrl + '/finance')
  const clients = page.locator('[data-nessie-finance-navigation]:visible').getByRole('link', { name: 'Clients', exact: true })
  await clients.waitFor()
  await take('finance-home-menu')
  await clients.click()
  const rows = page.getByRole('button').filter({ hasText: 'Live Harbour Studio' })
  await rows.nth(1).waitFor()
  const searched = page.waitForResponse(response => new URL(response.url()).searchParams.get('query') === 'Live Harbour')
  await page.getByRole('button', { name: /^Filters(?: \(\d+\))?$/ }).click()
  await page.getByRole('searchbox').fill('Live Harbour')
  await searched
  await page.keyboard.press('Escape')
  assert.equal(await rows.count(), 2)
  assert.ok((await rows.nth(1).innerText()).includes('two@example.invalid'))
  await take('live-clients-homonyms')
  await rows.nth(1).focus()
  await page.keyboard.press('Enter')
  await unavailable(page).waitFor()
  assert.ok(page.url().endsWith('/obj-company/record-2'))
  assert.ok(await client(page).locator('dl').getByText('two@example.invalid', { exact: true }).isVisible())
  await take('live-client-context')
  await page.goBack()
  await page.getByRole('button', { name: /^Filters(?: \(\d+\))?$/ }).click()
  await page.getByRole('searchbox').waitFor()
  assert.equal(await page.getByRole('searchbox').inputValue(), 'Live Harbour')
  await page.keyboard.press('Escape')
  await rows.nth(1).click(); await unavailable(page).waitFor()
  await client(page).getByRole('button', { name: 'View drafts', exact: true }).waitFor()
  assert.equal(await client(page).getByRole('button', { name: 'Client Finance', exact: true }).count(), 0)
  await client(page).getByRole('button', { name: 'View client in Clients', exact: true }).click()
  await page.waitForURL(url => url.pathname.startsWith('/comms/records/') && !url.searchParams.has('section'))
  await chooseSection(page, 'Finance')
  await unavailable(page).waitFor()
  assert.equal(await client(page).getByText('two@example.invalid', { exact: true }).count(), 0)
  await take('business-finance-section')
  assert.equal(await client(page).getByRole('button', { name: 'View drafts', exact: true }).count(), 1)
  assert.equal(await client(page).getByRole('button', { name: 'View client in Clients', exact: true }).count(), 0)
  await client(page).getByRole('button', { name: 'View in Finance', exact: true }).click()
  await unavailable(page).waitFor()
  assert.ok(page.url().endsWith('/obj-company/record-2'))
  // Real browser Back restores the origin's section rather than constructing a second ledger.
  await page.goBack()
  await page.waitForURL(url => url.searchParams.get('section') === 'finance')
  await page.reload(); await unavailable(page).waitFor()
  await chooseSection(page, 'Details')
  await page.waitForURL(url => !url.searchParams.has('section'))
  await chooseSection(page, 'Finance'); await unavailable(page).waitFor()
  for (const path of ['/comms/customers/deepcrm/' + fixture.binding.teamId + '/record-1',
    '/comms/records/deepcrm/' + fixture.binding.teamId + '/obj-person/record-1']) {
    await page.goto(adminUrl + path)
    await chooseSection(page, 'Finance'); await unavailable(page).waitFor()
    await take(path.includes('/records/') ? 'generic-person-finance-section' : 'person-finance-section')
    assert.ok((await client(page).innerText()).includes('Casey Morgan'))
    await page.reload(); await unavailable(page).waitFor()
  }
  const reads = fixture.calls.filter(call => call.pathname.endsWith('/resolve')).length
  await page.goto(adminUrl + '/finance/overview')
  await page.locator('[data-finance-screen="overview"]').waitFor()
  assert.equal((await page.locator('body').innerText()).includes('Live Harbour Studio'), false)
  const serialized = await page.evaluate(async () => {
    const store = await import('/src/components/features/finance/mock-store.ts')
    store.resetFinanceMock()
    let value
    store.updateFinanceMock(current => { value = JSON.stringify(current); return current })
    return value
  })
  assert.equal(serialized.includes(fixture.binding.authorityBindingId), false)
  assert.equal(serialized.includes('Live Harbour Studio'), false)
  await page.goto(adminUrl + fixture.path())
  await unavailable(page).waitFor()
  assert.ok(fixture.calls.filter(call => call.pathname.endsWith('/resolve')).length > reads)
  assert.equal(fixture.calls.some(call => call.pathname.startsWith('/api/finance/') && call.method !== 'GET'), false)
  assert.ok(fixture.calls.some(call => call.query.query === 'Live Harbour'))
}

export const failureJourney = async ({ page, fixture, adminUrl, take }) => {
  for (const state of ['unconfigured', 'unsupported', 'denied', 'unavailable', 'schema_mismatch', 'binding_changed']) {
    fixture.setCapabilitiesState(state)
    await page.goto(adminUrl + '/finance/live/clients')
    await page.locator('[role="alert"]').filter({ hasText: /records|source/ }).first().waitFor()
    assert.equal(await page.locator('[data-client-finance-context]').count(), 0)
    await take('capability-' + state)
    if (state === 'binding_changed') {
      await page.getByRole('button', { name: 'Open Customer records settings', exact: true }).waitFor()
      assert.equal(await page.getByRole('button', { name: 'Choose client', exact: true }).count(), 0)
      assert.match(await page.locator('[data-finance-live="picker"]:visible').getByRole('alert').innerText(), /This team’s customer record source changed/)
    }
  }
  fixture.setCapabilitiesState(null); fixture.setPaging(true); fixture.expireNextCursor()
  await page.goto(adminUrl + '/finance/live/clients')
  await page.getByRole('button', { name: 'Next page', exact: true }).click()
  await page.getByText('This page has expired. Start browsing again.', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Retry', exact: true }).click()
  await page.getByText('one@example.invalid', { exact: false }).first().waitFor()
  assert.equal(fixture.calls.filter(call => call.pathname === '/api/finance/clients').at(-1)?.query.cursor, undefined)
  await page.goto(adminUrl + '/finance/live/clients')
  await page.getByRole('button', { name: 'Next page', exact: true }).click()
  await page.getByText('two@example.invalid', { exact: false }).first().waitFor()
  await page.getByRole('button', { name: /^Filters(?: \(\d+\))?$/ }).click()
  await page.getByRole('searchbox').fill('no permitted primary name')
  await page.getByText('No clients match your search. Try another name.', { exact: true }).waitFor()
  assert.equal(fixture.calls.filter(call => call.query.query === 'no permitted primary name').at(-1)?.query.cursor, undefined)
  fixture.setPaging(false); fixture.setEmpty(true)
  await page.goto(adminUrl + '/finance/live/clients')
  await page.getByText('No clients are available in this record type.', { exact: true }).waitFor()
  await take('live-clients-empty'); fixture.setEmpty(false)
  for (const [state, copy] of [['denied', 'You do not have access to these customer records.'],
    ['unavailable', 'Customer records could not be loaded. Try again.'],
    ['not_found', 'This client is unavailable or you do not have access.'],
    ['source_changed', 'Customer record settings changed. Check access again.']]) {
    fixture.setFailure(state); await page.goto(adminUrl + fixture.path())
    const retry = page.getByRole('button', { name: 'Retry', exact: true })
    await page.getByText(copy, { exact: true }).waitFor()
    assert.equal(await page.locator('[data-client-finance-context]').count(), 0)
    await take('resolve-' + state)
    fixture.setFailure(null)
    if (await retry.isVisible()) { await retry.click(); await unavailable(page).waitFor() }
  }
  for (const [role, alias] of [['business', 'businesses'], ['person', 'customers']]) {
    for (const [state, copy] of [['denied', 'You do not have access to these customer records.'],
      ['unsupported', 'This customer record source is not supported.'],
      ['unconfigured', 'Customer records are not configured for this team.'],
      ['unavailable', 'Customer records could not be loaded. Try again.']]) {
      fixture.setRoleFailure(role, state)
      await page.goto(adminUrl + '/comms/' + alias + '/deepcrm/' + fixture.binding.teamId + '/record-1?section=finance')
      await page.getByText(copy, { exact: true }).waitFor()
      assert.equal(await page.locator('[data-client-finance-context]').count(), 0)
      fixture.setRoleFailure(role, null)
    }
  }
  await page.goto(adminUrl + fixture.path('business', 'record-1', fixture.binding.namespaceId))
  await page.getByText('This link uses a previous customer record source. Choose the client from the current source.', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Choose client', exact: true }).click()
  await page.getByRole('button', { name: /^Filters(?: \(\d+\))?$/ }).click()
  await page.getByRole('searchbox', { name: 'Search clients', exact: true }).waitFor()
  await page.getByRole('button').filter({ hasText: 'two@example.invalid' }).waitFor()
  await page.goto(adminUrl + fixture.path('business', 'record-1', fixture.binding.namespaceId))
  await page.getByText('This link uses a previous customer record source. Choose the client from the current source.', { exact: true }).waitFor()
  await take('copied-binding-retired')
  for (const path of ['/finance/live/unknown', '/finance/live/clients/bad',
    fixture.path().replace(fixture.binding.teamId, fixture.ids.otherTeam)]) {
    const before = fixture.calls.filter(call => call.pathname.endsWith('/resolve')).length
    await page.goto(adminUrl + path)
    const malformed = path.endsWith('/unknown') || path.endsWith('/clients/bad')
    await page.getByText(malformed ? 'This Finance page does not exist.'
      : 'This client link is invalid or belongs to another selected team.', { exact: true }).waitFor()
    if (malformed) await page.getByRole('button', { name: 'Back to Finance', exact: true }).last().click()
    assert.equal(fixture.calls.filter(call => call.pathname.endsWith('/resolve')).length, before)
    assert.equal(await page.locator('[data-finance-screen]').count(), 0)
  }
}

export const freshnessJourney = async ({ page, fixture, adminUrl, take }) => {
  await page.goto(adminUrl + fixture.path()); await unavailable(page).waitFor()
  fixture.setFailure('denied')
  // Exercise the existing resume event while retaining the same principal/team/binding.
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await page.getByText('You do not have access to these customer records.', { exact: true }).waitFor()
  assert.equal(await page.locator('[data-client-finance-context]').count(), 0)
  await take('same-team-revoked')
  fixture.setFailure(null); await page.getByRole('button', { name: 'Retry', exact: true }).click()
  await unavailable(page).waitFor()
  fixture.hold()
  await page.goto(adminUrl + fixture.path('business', 'record-2'))
  await fixture.waitForHeld()
  await page.locator('[data-finance-live="context"]:visible')
    .getByText('Checking access…', { exact: true }).waitFor()
  await page.goto(adminUrl + '/finance/overview')
  fixture.release()
  await page.locator('[data-finance-screen="overview"]').waitFor()
  assert.equal(await page.locator('[data-client-finance-context]:visible').count(), 0)
  assert.equal((await page.locator('body').innerText()).includes('Live Harbour Studio'), false)
}
