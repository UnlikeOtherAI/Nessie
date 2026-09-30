import { contactCrmSchema, contactCrmCatalog } from './contact-crm.mjs'
import { join } from 'node:path'

const assert = (value, message) => { if (!value) throw new Error(message) }
const json = (route, data) => route.fulfill({
  body: JSON.stringify({ data }), contentType: 'application/json', status: 200,
})

/** Real Contacts/router/overlay against the existing provider HTTP fixture seam. */
const creationFixture = (createCommsFixtures, {
  configured = true, canConfigure = true, multiple = false, otherConfigured = false,
} = {}) => {
  const base = createCommsFixtures()
  const created = []
  const creates = []
  let refuses = false
  const team = (id, name) => ({ id, name, externalOrgId: 'portal-123', externalTeamId: 'portal-123', canConfigure })
  const authority = (teamId) => ({ teamId, provider: 'hubspot', externalOrgId: 'portal-123',
    externalTeamId: 'portal-123', providerAccountId: 'portal-123', objectType: null,
    displayNameAttribute: null, emailAttribute: null })
  return {
    ...base, creates, refuse: (value) => { refuses = value },
    async respond(route, request) {
      const url = new URL(request.url())
      if (url.pathname === '/api/comms/crm-authorities') return json(route, {
        catalogEntryId: base.ids.endpoint,
        teams: [team(base.ids.team, 'Support'), ...(multiple ? [team(base.ids.otherTeam, 'Sales')] : [])],
        authorities: [...(configured ? [authority(base.ids.team)] : []),
          ...(multiple && (configured || otherConfigured) ? [authority(base.ids.otherTeam)] : [])],
      })
      if (url.pathname.startsWith('/api/comms/crm-records/contacts/') && url.pathname.endsWith('/records') && request.method() === 'POST') {
        const body = request.postDataJSON()
        creates.push({ ...body, teamId: url.pathname.split('/')[6] })
        if (refuses) return route.fulfill({ status: 403, contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'CRM_UNAUTHORIZED', message: 'HubSpot access needs reconnection or permission.' } }) })
        // Give the pending controls enough time to be observed without creating real provider records.
        await new Promise((resolve) => setTimeout(resolve, 250))
        const record = { key: { provider: 'hubspot', orgId: 'portal-123', teamId: 'portal-123', recordId: 'created-17' },
          displayName: body.values.firstname, emails: body.values.email ? [body.values.email] : [],
          phones: [], fetchedAt: new Date().toISOString() }
        created.push(record)
        return json(route, { state: 'done', recordId: 'created-17' })
      }
      if (url.pathname === '/api/comms/customers' && request.method() === 'GET') return json(route, {
        records: created, scopes: configured ? [{ teamId: base.ids.team, provider: 'hubspot', status: 'ready', nextCursor: null }] : [],
        nextCursor: null,
      })
      if (url.pathname.startsWith('/api/comms/crm-profiles/') && url.pathname.endsWith('/catalog'))
        return json(route, contactCrmCatalog(base.ids.team, canConfigure))
      if (url.pathname.endsWith('/relations/pending')) return json(route, null)
      if (url.pathname.startsWith('/api/comms/crm-records/') && url.pathname.endsWith('/schema'))
        return json(route, contactCrmSchema(base.ids.team, 'contacts', canConfigure))
      if (url.pathname.startsWith('/api/comms/crm-records/') && url.pathname.endsWith('/created-17')) {
        const record = created[0]
        return json(route, { schema: contactCrmSchema(base.ids.team, 'objects', canConfigure),
          record: { id: 'created-17', displayName: record.displayName, version: '1',
            values: { firstname: record.displayName, email: record.emails[0] }, redactedKeys: [] } })
      }
      if (url.pathname.endsWith('/created-17')) return json(route, created[0])
      return base.respond(route, request)
    },
  }
}

export const walkClientCreation = async ({ adminUrl, browser, createCommsFixtures, createPage, shots }) => {
  const fixture = creationFixture(createCommsFixtures, { multiple: true })
  const { context, page } = await createPage(browser, fixture, 1440, 900)
  try {
    await page.goto(`${adminUrl}/comms/customers?team=${fixture.ids.otherTeam}`, { waitUntil: 'domcontentloaded' })
    const add = page.getByRole('button', { name: 'Add client', exact: true })
    await add.waitFor()
    const bounds = await add.boundingBox()
    assert(bounds.x > 1000 && bounds.y < 140, 'Add client is not in the top-right header')
    await add.click()
    let dialog = page.getByRole('dialog', { name: 'Add client' })
    await dialog.getByLabel(/^Name\s*\*?$/).waitFor()
    assert(await dialog.getByRole('combobox').count() === 0, 'Creation asks for the team already selected in the shell')
    await dialog.getByLabel(/^Name\s*\*?$/).fill('   ')
    await dialog.getByRole('button', { name: 'Add client', exact: true }).click()
    await dialog.getByRole('alert').getByText('Check the required fields and the format of the entered values.').waitFor()
    assert(fixture.creates.length === 0, 'Whitespace name caused a CRM create')
    await dialog.getByLabel(/^Name\s*\*?$/).fill('Robin Smith')
    await dialog.getByLabel('Email', { exact: true }).fill('invalid-email')
    await dialog.getByRole('button', { name: 'Add client', exact: true }).click()
    assert(fixture.creates.length === 0, 'Invalid email caused a CRM create')
    await dialog.getByLabel('Email', { exact: true }).fill('robin@example.com')
    fixture.refuse(true)
    await dialog.getByRole('button', { name: 'Add client', exact: true }).click()
    await dialog.getByRole('alert').getByText(/Check your CRM permissions/).waitFor()
    await page.screenshot({ path: join(shots, 'client-create-refusal.png'), fullPage: true })
    fixture.refuse(false)
    await dialog.getByRole('button', { name: 'Add client', exact: true }).click()
    await dialog.getByRole('button', { name: 'Saving…', exact: true }).waitFor()
    assert(await dialog.getByRole('button', { name: 'Saving…', exact: true }).isDisabled(), 'Pending create stayed clickable')
    await page.waitForURL('**/comms/records/hubspot/*/0-1/created-17')
    await page.getByRole('heading', { name: 'Robin Smith', exact: true }).waitFor()
    assert(fixture.creates.length === 2, 'One retry caused extra CRM creates')
    assert(fixture.creates[1].teamId === fixture.ids.team, 'The create used the directory filter instead of the active team')
    await page.getByRole('navigation', { name: 'Clients' }).getByRole('link', { name: 'CRM records', exact: true }).click()
    await page.getByRole('heading', { name: 'CRM records', exact: true }).waitFor()
    await page.getByRole('table').getByRole('link', { name: 'Robin Smith', exact: true }).waitFor()
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByRole('table').getByRole('link', { name: 'Robin Smith', exact: true }).waitFor()
    await page.screenshot({ path: join(shots, 'client-records-after-create.png'), fullPage: true })
    await page.getByRole('button', { name: 'Add client', exact: true }).click()
    dialog = page.getByRole('dialog', { name: 'Add client' })
    await dialog.getByLabel(/^Name\s*\*?$/).waitFor()
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
  } finally { await context.close() }

  const phoneFixture = creationFixture(createCommsFixtures)
  const phone = await createPage(browser, phoneFixture, 390, 844)
  try {
    await phone.page.goto(`${adminUrl}/comms/customers`, { waitUntil: 'domcontentloaded' })
    await phone.page.getByRole('button', { name: 'Add client', exact: true }).click()
    const dialog = phone.page.getByRole('dialog', { name: 'Add client' })
    await dialog.getByLabel(/^Name\s*\*?$/).fill('Phone client')
    assert(await dialog.getByRole('combobox').count() === 0, 'Phone creation asks for a redundant team selection')
    const bounds = await dialog.boundingBox()
    assert(bounds.x >= 0 && bounds.x + bounds.width <= 390, 'The phone create dialog overflows')
    await phone.page.screenshot({ path: join(shots, 'client-create-phone.png'), fullPage: true })
    await dialog.getByRole('button', { name: 'Add client', exact: true }).click()
    await phone.page.waitForURL('**/created-17')
    await phone.page.getByRole('heading', { name: 'Phone client', exact: true }).waitFor()
    assert(phoneFixture.creates[0].teamId === phoneFixture.ids.team, 'Phone creation lost the active team')
  } finally { await phone.context.close() }

  for (const canConfigure of [true, false]) {
    const noCrm = creationFixture(createCommsFixtures, {
      configured: false, canConfigure, multiple: true, otherConfigured: true,
    })
    const empty = await createPage(browser, noCrm, 1024, 800)
    try {
      await empty.page.goto(`${adminUrl}/comms/customers`, { waitUntil: 'domcontentloaded' })
      await empty.page.getByRole('button', { name: 'Add client', exact: true }).click()
      const dialog = empty.page.getByRole('dialog', { name: 'Add client' })
      await dialog.getByText('Set up a CRM for this team before adding clients.').waitFor()
      if (canConfigure) {
        const setup = dialog.getByRole('link', { name: 'Set up CRM' })
        await setup.waitFor()
        assert(await setup.getAttribute('href') === `/comms/crm-settings?team=${noCrm.ids.team}`,
          'CRM setup lost the active team')
      }
      else await dialog.getByText('Ask a team owner or administrator to set up the CRM.').waitFor()
      assert(await dialog.getByRole('button', { name: 'Add client', exact: true }).count() === 0, 'No-CRM state offered a dead create')
      assert(noCrm.creates.length === 0, 'No CRM on the active team created in a different team')
    } finally { await empty.context.close() }
  }
}
