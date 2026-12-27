import assert from 'node:assert/strict'
import { createCommsPage } from './browser-context.mjs'
import { assertClientsProof, observeClientsPage, strictClientsFixture } from './clients-proof.mjs'
import { createCommsFixtures } from './fixtures.mjs'

/** Use the actual People disclosure. The sales stages in Inbox and Outbox have a different source. */
export const verifyPeopleStages = async (browser, adminUrl, width) => {
  const proof = strictClientsFixture(createCommsFixtures())
  const { context, page } = await createCommsPage(browser, proof.fixture, width, 844, false, width === 390)
  const errors = observeClientsPage(page)
  const menu = page.getByRole('navigation', { name: 'Clients', exact: true })
  const show = menu.getByRole('button', { name: 'Show lifecycle stages', exact: true })
  const hide = menu.getByRole('button', { name: 'Hide lifecycle stages', exact: true })
  let release
  const held = new Promise(resolve => { release = resolve })
  const ready = { state: 'ready', teamId: proof.fixture.ids.team, provider: 'deepcrm', stages: [] }
  let data = { state: 'not_configured' }
  let reads = 0
  await context.route('**/api/v1/comms/overview/stages*', async route => {
    reads += 1
    await held
    if (!data) return route.fulfill({
      status: 403, json: { error: { code: 'FORBIDDEN', message: 'Fixture access revoked' } },
    })
    return route.fulfill({ json: { data } })
  })
  try {
    const path = width === 390 ? '/comms' : '/comms/outbox'
    await page.goto(`${adminUrl}${path}`, { waitUntil: 'domcontentloaded' })
    await show.waitFor()
    assert.equal(reads, 0)
    await show.click()
    assert.equal(await hide.getAttribute('aria-expanded'), 'true')
    const id = await hide.getAttribute('aria-controls')
    assert.ok(id)
    const children = menu.locator(`[id="${id}"]`)
    await children.getByRole('status', { name: 'Loading lifecycle stages…' }).waitFor()
    release()
    const unconfigured = children.getByText('Customer records are not set up for this team yet.', { exact: true })
    await unconfigured.waitFor()
    await menu.getByRole('link', { name: 'People', exact: true }).waitFor()
    await menu.getByRole('link', { name: 'Contact forms', exact: true }).waitFor()
    await hide.click()
    await children.waitFor({ state: 'detached' })
    assert.equal(await show.getAttribute('aria-expanded'), 'false')
    await show.click()
    await unconfigured.waitFor()
    for (const [response, message] of [
      [{ state: 'needs_team' }, 'Choose a team to see its lifecycle stages'],
      [ready, 'No lifecycle stages are set up yet.'],
      [{ state: 'unavailable', provider: 'deepcrm' }, 'Lifecycle stages could not be loaded.'],
    ]) {
      data = response
      await page.reload({ waitUntil: 'domcontentloaded' })
      await hide.waitFor()
      await children.getByText(message, { exact: true }).waitFor()
    }
    const retry = children.getByRole('button', { name: 'Retry' })
    data = { ...ready, stages: [{ key: 'trial', label: 'Trial' }] }
    await retry.click()
    const stage = children.getByRole('link', { name: 'Trial' })
    await stage.waitFor()
    assert.equal(new URL(await stage.getAttribute('href'), adminUrl).searchParams.get('stage'), 'trial')
    data = null
    await page.reload({ waitUntil: 'domcontentloaded' })
    await children.getByText('You don’t have access to these stages.', { exact: true }).waitFor()
    assert.equal(await retry.count(), 0)
    assert.equal(await stage.count(), 0)
    assertClientsProof(proof, errors)
  } finally {
    release()
    await context.close()
  }
}
