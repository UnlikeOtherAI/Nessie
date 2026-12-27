import assert from 'node:assert/strict'

/** The CRM record is available throughout. Only its linked contacts fail. */
export const verifyContactRecovery = async ({ page, fixture, person, section }) => {
  const contact = '/api/v1/comms/contacts/' + fixture.ids.contact
  const retry = page.getByText(/^Could not load linked emails and numbers\./)
    .getByRole('button', { name: 'Retry', exact: true })
  const addresses = page.getByRole('list', { name: 'Emails and numbers' })
  const languages = page.getByRole('heading', { name: 'Languages', exact: true })
  const duplicate = page.getByText('Casey M. is linked to this person too, and may be the same contact.', { exact: true })
  const writes = fixture.calls.length
  let failure = 'refused'
  let assignments = 0
  const intercept = (route, request) => {
    const { pathname } = new URL(request.url())
    if (pathname === '/api/v1/comms/contact-assignments') assignments++
    if (pathname === contact && failure === 'refused') {
      return route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE' } } })
    }
    if (failure === 'merged' && pathname !== contact && /^\/api\/v1\/comms\/contacts\/[\da-f-]{36}$/.test(pathname)) {
      return route.fulfill({ json: { data: { status: 'merged', survivorId: fixture.ids.contact } } })
    }
    return route.fallback()
  }
  const pattern = '**/api/v1/comms/**'
  await page.route(pattern, intercept)
  try {
    for (const count of [1, 2]) {
      fixture.setLinkedContacts(count)
      await page.goto(person + '?section=details')
      await retry.waitFor()
      await page.getByLabel('Job title', { exact: true }).waitFor()
      assert.equal(await page.getByTestId('person-reach').count(), 0)
      assert.equal(await page.getByText('No emails or numbers are linked to this person yet.').count(), 0)
      assert.equal(await languages.count(), 0)
      assert.equal(await duplicate.count(), 0)
    }
    failure = null
    await retry.click()
    await addresses.getByText('casey@acme.example', { exact: true }).waitFor()
    await addresses.getByText('+447700900123', { exact: true }).waitFor()
    await languages.waitFor()
    await duplicate.waitFor()
    await section(page, 'History')
    const history = page.getByRole('tabpanel').getByText('Linked to Casey Morgan', { exact: true })
    await history.waitFor()
    failure = 'merged'
    await page.reload()
    await retry.waitFor()
    assert.equal(await history.count(), 0)
    assert.equal(new URL(page.url()).searchParams.get('section'), 'history')
    const before = assignments
    fixture.setLinkedContacts(1)
    await retry.click()
    await history.waitFor()
    assert.ok(assignments > before, 'Retry must resolve the current links after a merge')
    assert.equal(await duplicate.count(), 0)
    assert.equal(fixture.calls.length, writes)
  } finally {
    await page.unroute(pattern, intercept)
    fixture.setLinkedContacts(0)
  }
}
