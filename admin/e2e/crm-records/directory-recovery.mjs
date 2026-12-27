import assert from 'node:assert/strict'
import { createCommsPage } from '../comms/page.mjs'
import { adminUrl } from '../connected-mail/servers.mjs'
import { createProfileFixture } from './profile-fixture.mjs'

export const verifyDirectoryRecovery = async (browser, width) => {
  const fixture = createProfileFixture('deepcrm')
  const scope = 'deepcrm/' + fixture.ids.team
  const index = adminUrl + '/comms/objects/' + scope
  const authorities = '/api/v1/comms/crm-authorities'
  const catalog = '/api/v1/comms/crm-profiles/' + scope + '/catalog'
  const records = '/api/v1/comms/crm-records/objects'
  const reads = []
  let unavailable = authorities
  const { page, context } = await createCommsPage(browser, { ...fixture, respond: (route, request) => {
    const url = new URL(request.url())
    if (url.pathname === records) reads.push(url.searchParams)
    if (url.pathname === unavailable) {
      return route.fulfill({ status: 503, json: { error: { code: 'CRM_UNAVAILABLE' } } })
    }
    return fixture.respond(route, request)
  } }, width, 900)
  const retry = (message) => page.getByText(message).getByRole('button', { name: 'Retry', exact: true })
  const fieldsRetry = retry(/^CRM fields could not be loaded/)
  const falseEmpty = page.getByText(/^(No records match\.|No records found\.|Customer records are not set up)/)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  try {
    await page.goto(index + '/' + fixture.objects.business + '?q=Harbour')
    const teamRetry = retry(/^Could not load your CRM teams/)
    await teamRetry.waitFor()
    assert.equal(await falseEmpty.count(), 0)
    unavailable = catalog
    await teamRetry.click()
    await fieldsRetry.waitFor()
    assert.equal(await falseEmpty.count(), 0)
    assert.equal(reads.length, 0, 'A record type has to resolve before the directory is read')

    unavailable = records
    await fieldsRetry.click()
    const search = page.getByRole('searchbox', { name: 'Search records', exact: true })
    await search.waitFor()
    await fieldsRetry.waitFor()
    assert.equal(await search.inputValue(), 'Harbour')
    assert.equal(await falseEmpty.count(), 0)
    assert.ok(reads.length > 0)
    unavailable = null
    await fieldsRetry.click()
    await page.getByRole('link', { name: 'Harbour Holdings', exact: true }).waitFor()
    assert.equal(await search.inputValue(), 'Harbour')
    for (const read of reads) {
      assert.equal(read.get('teamId'), fixture.ids.team)
      assert.equal(read.get('objectId'), fixture.objects.business)
      assert.equal(read.get('query'), 'Harbour')
    }
    const before = reads.length
    await page.goto(index + '/missing-type')
    await page.getByText('Unknown record type', { exact: true }).waitFor()
    assert.equal(reads.length, before)
    assert.equal(await falseEmpty.count(), 0)
    assert.equal(fixture.writes.length, 0)
    assert.deepEqual(errors, [])
  } finally { await context.close() }
}
