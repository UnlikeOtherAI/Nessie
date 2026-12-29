import assert from 'node:assert/strict'
import { CrmDirectorySchema, CrmRecordDetailSchema } from '@nessie/schemas'
import { catalog, en } from './browser.mjs'

/** In a new, unsaved shift. Both directories have a record called 42, on different objects. */
export const checkCustomerSearch = async (page, planning, teamId) => {
  const base = '/api/v1/comms/crm-records/'
  const route = '**' + base + '**'
  const detail = base + 'objects/deepcrm/' + teamId + '/objects/people/records/42'
  const identity = { provider: 'deepcrm', teamId, authorityId: 'synthetic', authorityVersion: '1' }
  const record = { id: '42', version: '1', values: {}, redactedKeys: [] }
  const details = []
  let attempts = 0
  const respond = async request => {
    const url = new URL(request.request().url())
    const kind = url.pathname.slice(base.length)
    if (kind === 'businesses' || kind === 'contacts') {
      const query = url.searchParams.get('query')
      if (query === 'Unconfigured' || query === 'Absent') {
        const scopes = query === 'Absent' ? [{ teamId, status: 'ready', nextCursor: null }] : []
        const data = CrmDirectorySchema.parse({ records: [], scopes, nextCursor: null })
        return request.fulfill({ json: { data } })
      }
      const old = query === 'Old'
      const business = kind === 'businesses'
      const failed = !old && !business && ++attempts === 1
      const displayName = old ? 'Old company' : business ? 'Casey Studio' : 'Casey Morgan'
      const data = CrmDirectorySchema.parse({
        records: failed || (old && !business) ? [] : [{ ...record, ...identity, displayName,
          objectId: business ? 'companies' : 'people' }],
        scopes: [{ teamId, status: failed ? 'CRM_MAPPING_INVALID' : 'ready', nextCursor: null }], nextCursor: null,
      })
      return request.fulfill({ json: { data } })
    }
    details.push(url.pathname)
    if (url.pathname !== detail) return request.fulfill({ status: 404, json: {} })
    const data = CrmRecordDetailSchema.parse({
      record: { ...record, displayName: 'Casey Morgan' },
      schema: { ...identity, kind: 'objects', objectId: 'people', objectType: 'person', nameField: 'name',
        schemaVersion: '1', canConfigure: false, fields: [] },
    })
    return request.fulfill({ json: { data } })
  }
  await page.route(route, respond)
  try {
    await planning.getByRole('button', { name: en.extra.links, exact: true }).click()
    const field = planning.getByPlaceholder(en.customer.find)
    const results = page.getByRole('listbox', { name: en.customer.find, exact: true })
    const noDirectory = catalog('en-GB', 'commsCrm').create.noCrm
    await field.fill('Unconfigured')
    await results.getByText(noDirectory).waitFor()
    assert.equal(await results.getByText(en.customer.none).count(), 0)
    await field.fill('Absent')
    await results.getByText(en.customer.none).waitFor()
    assert.equal(await results.getByText(noDirectory).count(), 0)
    await field.fill('Old')
    const old = page.getByRole('option', { name: 'Old company' })
    await old.waitFor()
    await field.fill('Casey')
    assert.equal(await old.count(), 0)
    const failed = page.getByRole('dialog', { name: en.customer.find, exact: true })
    await failed.getByText(en.customer.failed).waitFor()
    await failed.getByText('Casey Studio').waitFor()
    assert.equal(await failed.getByText(en.customer.none).count(), 0)
    await failed.getByRole('button', { name: catalog('en-GB', 'common').retry, exact: true }).click()
    await page.getByRole('option', { name: 'Casey Morgan', exact: true }).click()
    await planning.locator('.cal-chip', { hasText: 'Casey Morgan' }).waitFor()
    assert.deepEqual(details, [detail])
    assert.equal(attempts, 2)
  } finally {
    await page.unroute(route, respond)
  }
}
