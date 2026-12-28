import assert from 'node:assert/strict'

/** Only read the organiser's setup. The simulated failures never touch a provider or send a meeting. */
export const checkMeetingAccess = async ({ page, goto, en, dayKey, person }) => {
  const url = '/api/v1/comms/calendar/meetings'
  let outcome = 'not_connected'
  let writes = 0
  await page.route(`**${url}`, (route) => {
    writes++
    return route.abort()
  })
  await page.route(`**${url}/access`, (route) => outcome === 'failure'
    ? route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Try again.' } } })
    : route.fulfill({ json: { data: { refusal: outcome } } }))

  const dialog = page.getByRole('dialog', { name: en.schedule.title })
  const show = page.getByRole('button', { name: en.schedule.open, exact: true })
  const checkSetup = async () => {
    const unavailable = outcome === 'no_provider'
    const reason = unavailable ? en.schedule.noProvider : en.schedule.refusal[outcome]
    await dialog.getByText(reason, { exact: true }).waitFor()
    const accounts = dialog.getByRole('button', { name: en.schedule.openAccounts })
    if (unavailable) assert.equal(await accounts.count(), 0)
    else await accounts.waitFor()
    assert.equal(await dialog.getByLabel(en.schedule.what).count(), 0)
    assert.equal(await dialog.getByText(en.schedule.howItWorks).count(), 0)
    assert.equal(await dialog.getByRole('button', { name: en.schedule.create }).count(), 0)
    await dialog.getByRole('button', { name: en.schedule.cancel }).click()
    await dialog.waitFor({ state: 'detached' })
  }
  // A readable teammate and no self row cannot establish or rule out the organiser's write access.
  const path = `/calendar?day=${dayKey}&people=${person}`
  await goto(page, `${path}&schedule=1&guest=customer@example.test`)
  await checkSetup()
  assert.equal(new URL(page.url()).searchParams.has('guest'), false)
  assert.equal(new URL(page.url()).searchParams.has('schedule'), false)
  for (const reason of ['no_provider', 'needs_permission', 'needs_reauthorization', 'ambiguous']) {
    outcome = reason
    await show.click()
    await checkSetup()
  }
  outcome = 'failure'
  await goto(page, `${path}&schedule=1&guest=customer@example.test`)
  await dialog.getByText(en.schedule.accessFailed, { exact: false }).waitFor()
  assert.equal(await dialog.getByLabel(en.schedule.what).count(), 0)
  outcome = null
  const directory = Promise.withResolvers()
  let members = [{ userId: person, email: 'teammate@example.test' }]
  await page.route(url => url.pathname === '/api/v1/identity/team/members'
    && url.searchParams.get('status') === 'ACTIVE' && url.searchParams.get('limit') === '100', async route => {
    await directory.promise
    await route.fulfill({ json: { data: { items: members }, meta: { hasMore: false } } })
  })
  const guests = dialog.getByLabel(en.schedule.guests)
  const title = dialog.getByLabel(en.schedule.what)
  const submit = dialog.getByRole('button', { name: en.schedule.create })
  const missing = dialog.getByText(en.schedule.noAddress.split('{{names}}')[0], { exact: false })
  try {
    await dialog.getByRole('button', { name: 'Retry' }).click()
    await title.fill('Local review')
    assert.equal(await guests.inputValue(), 'customer@example.test')
    assert.ok(await guests.isDisabled(), 'an edit could discard incoming teammate addresses')
    assert.ok(await submit.isDisabled(), 'the meeting could be created without pending guests')
    assert.equal(await missing.count(), 0, 'a pending address was reported as missing')
    await title.press('Enter')
    assert.equal(writes, 0)
  } finally {
    directory.resolve()
  }
  await page.waitForFunction(() => document.querySelector('#tcal-schedule-guests')?.value
    === 'teammate@example.test, customer@example.test')
  assert.equal(await title.inputValue(), 'Local review')
  assert.ok(await guests.isEnabled())
  assert.ok(await submit.isEnabled())
  await dialog.getByRole('button', { name: en.schedule.cancel }).click()
  await dialog.waitFor({ state: 'detached' })

  members = []
  await goto(page, `${path}&schedule=1&guest=customer@example.test`)
  await missing.waitFor()
  assert.equal(await guests.inputValue(), 'customer@example.test')
  await guests.fill('customer@example.test, manual@example.test')
  assert.equal(await missing.count(), 0)
  await dialog.getByRole('button', { name: en.schedule.cancel }).click()
  await dialog.waitFor({ state: 'detached' })

  // Answer the new day entirely here. The previous day's events cannot tell us who is free tomorrow.
  const nextDay = Promise.withResolvers()
  const isWeek = url => url.pathname === '/api/v1/comms/calendar/team-week' && url.searchParams.get('people') === person
  await page.route(isWeek, async route => {
    const range = new URL(route.request().url()).searchParams
    const row = { userId: person, displayName: 'New day fixture', self: false, colour: null }
    await nextDay.promise
    await route.fulfill({ json: { data: {
      from: range.get('from'), to: range.get('to'), roster: [row], calendars: [], items: [], mine: [],
      people: [{ ...row, sharing: 'busy', calendar: 'connected', events: [], workingHours: null, timeOff: [] }],
    } } })
  })
  try {
    await Promise.all([
      page.waitForRequest(request => isWeek(new URL(request.url()))),
      page.getByRole('button', { name: en.nextDay, exact: true }).click(),
    ])
    await page.locator('.tcal-state').filter({ hasText: en.loading }).waitFor()
    assert.ok(await show.isDisabled(), 'Meetings wait for the day on screen')
    assert.equal(await page.locator('.tcal-free, .tcal-grid').count(), 0)
  } finally {
    nextDay.resolve()
  }
  await page.locator('.tcal-who-name').filter({ hasText: 'New day fixture' }).waitFor()
  assert.ok(await show.isEnabled())
  assert.equal(writes, 0)
}
