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
    await dialog.getByText(unavailable ? en.yours.noProvider : en.schedule.refusal[outcome], { exact: true }).waitFor()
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
  await dialog.getByRole('button', { name: 'Retry' }).click()
  await dialog.getByLabel(en.schedule.what).waitFor()
  assert.ok((await dialog.getByLabel(en.schedule.guests).inputValue()).includes('customer@example.test'))
  await dialog.getByRole('button', { name: en.schedule.cancel }).click()
  assert.equal(writes, 0)
}
