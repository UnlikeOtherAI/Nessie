import assert from 'node:assert/strict'
import { catalog } from './browser.mjs'
import { call } from './seed.mjs'

export const checkCalendarProviders = async (kit, page, session) => {
  const { yours, nessie } = catalog('en-GB', 'teamCalendar')
  const setup = '/calendar?tab=setup&part=own'
  const path = '**/api/v1/comms/providers'
  let failed = true
  let approvedCapabilities = ['calendar.read']
  let outlookAvailable = true
  const respond = route => failed
    ? route.fulfill({ status: 409, json: { error: { code: 'UNAVAILABLE', message: 'Try again' } } })
    : route.fulfill({ json: { data: { slackPosting: false, providers: [
      { provider: 'google', available: true, approvedCapabilities },
      { provider: 'microsoft', available: outlookAvailable },
      { provider: 'slack', available: true },
    ] } } })
  await page.route(path, respond)
  try {
    const accounts = page.getByRole('region', { name: yours.title, exact: true })
    const google = accounts.getByRole('button', { name: yours.connectGoogle })
    const outlook = accounts.getByRole('button', { name: yours.connectMicrosoft })
    await kit.goto(page, setup)
    await accounts.getByText(nessie.accountsFailed, { exact: false }).waitFor()
    assert.equal(await accounts.getByText(yours.noProvider).count(), 0)
    await accounts.locator('[data-time-off]').waitFor()
    failed = false
    await accounts.getByRole('button', { name: nessie.retryAccounts }).click()
    await google.waitFor()
    await outlook.waitFor()

    // Mail approval alone cannot start the Google Calendar consent flow.
    approvedCapabilities = ['gmail.read']
    await kit.goto(page, setup)
    await outlook.waitFor()
    assert.equal(await google.count(), 0)
    outlookAvailable = false
    await kit.goto(page, setup)
    await accounts.getByText(yours.noProvider, { exact: true }).waitFor()
    assert.equal(await google.count(), 0)
    assert.equal(await outlook.count(), 0)

    // Keep time in Nessie through the same API as Set up. No outside sign-in is started.
    approvedCapabilities = ['calendar.read']
    outlookAvailable = true
    const kept = await call(session.token, 'POST', '/api/v1/comms/calendars', { kind: 'person' })
    assert.ok(kept.status >= 200 && kept.status < 300, 'personal calendar created')
    await kit.goto(page, setup)
    await accounts.getByText(nessie.ownKept).waitFor()
    await google.waitFor()
    await outlook.waitFor()
  } finally {
    await page.unroute(path, respond)
  }
}
