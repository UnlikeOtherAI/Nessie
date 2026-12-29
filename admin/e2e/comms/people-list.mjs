import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { contactCrmSchema } from './contact-crm.mjs'

/**
 * People (docs/plans/2026-10-16-clients-people-list.md §1), walked through the
 * real Contacts page and menu over a mocked HTTP boundary: the CRM's people
 * with the few contacts not in it yet above them, Create person and Link,
 * the whole unlinked list, a lifecycle stage, and the older addresses that
 * still open People — at a desk and on a phone.
 */
const localesRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'i18n', 'locales')
const read = (name) => JSON.parse(readFileSync(join(localesRoot, 'en-GB', `${name}.json`), 'utf8'))
const crm = read('commsCrm')
const comms = read('comms')
const fill = (text, values = {}) => text.replace(/{{(\w+)}}/g, (_, key) => values[key] ?? '')
const assert = (value, message) => { if (!value) throw new Error(message) }
/** A request follows the address it was written for by a moment. */
const until = async (check, message) => {
  for (let tries = 0; tries < 50 && !check(); tries += 1) await new Promise((resolve) => setTimeout(resolve, 100))
  assert(check(), message)
}
const json = (route, data) => route.fulfill({ body: JSON.stringify({ data }), contentType: 'application/json' })

const now = '2026-10-16T09:00:00.000Z'
const hoursAgo = (hours) => new Date(Date.parse(now) - hours * 3_600_000).toISOString()
const uuid = (n) => `cccccccc-cccc-4ccc-8ccc-${String(n).padStart(12, '0')}`
const key = (recordId) => ({ provider: 'hubspot', orgId: 'portal-123', teamId: 'portal-123', recordId })

/** People and the contacts not in the CRM yet, over the shared Clients fixture. */
const peopleFixture = (createCommsFixtures) => {
  const base = createCommsFixtures()
  const endpoints = [{ id: base.ids.endpoint, label: 'Support' }]
  const summary = (id, label, channel, hours, extra = {}) => ({
    id, teamId: base.ids.team, label, seed: id, pictureUrl: null, providers: [channel.provider],
    channels: [{ handle: null, endpoints, ...channel }], identityCount: 1, recordLink: null, lifecycle: null,
    email: channel.provider === 'email' ? channel.senderKey : null,
    phone: channel.provider === 'whatsapp' ? channel.senderKey : null,
    openConversations: 0, hasOpenSuggestion: false, lastSeenAt: hoursAgo(hours), ...extra,
  })
  const caseyRecord = { key: key('contact-12'), displayName: 'Casey Morgan', companyLabel: 'Acme', lifecycle: 'Customer',
    fetchedAt: now, emails: ['casey@acme.example'], phones: [] }
  // The conversation's Casey wrote first; HubSpot already has a Casey, which is what the suggestion says.
  const unlinked = [
    summary(base.ids.contact, 'Casey Morgan', { provider: 'email', senderKey: 'casey@acme.example' }, 1,
      { hasOpenSuggestion: true, openConversations: 1 }),
    summary(uuid(1), 'Robin Novák', { provider: 'whatsapp', senderKey: '+420601234567' }, 3),
    summary(uuid(2), 'Priya Shah', { provider: 'email', senderKey: 'priya@lumen.example' }, 6),
    summary(uuid(3), 'Kofi Mensah', { provider: 'instagram', senderKey: '1784', handle: 'kofi.designs' }, 20),
    summary(uuid(4), 'Marta Silva', { provider: 'email', senderKey: 'marta@silva.example' }, 30),
    summary(uuid(5), 'Leo Hartmann', { provider: 'email', senderKey: 'leo@hartmann.example' }, 50),
    summary(uuid(6), 'Ines Duarte', { provider: 'email', senderKey: 'ines@duarte.example' }, 70),
  ]
  const dana = summary(uuid(9), 'Dana Whitfield', { provider: 'email', senderKey: 'dana@whitfield.example' }, 2, {
    lifecycle: 'Customer', phone: '+447700900123', openConversations: 2,
    recordLink: { status: 'ready', id: uuid(19), key: key('contact-31'), source: 'manual', linkedAt: now, linkedBy: null,
      record: { key: key('contact-31'), displayName: 'Dana Whitfield', lifecycle: 'Customer', fetchedAt: now,
        emails: ['dana@whitfield.example'], phones: ['+447700900123'] } },
  })
  const people = [
    { row: { ...dana, kind: 'contact' }, stage: 'customer', name: 'Dana Whitfield' },
    { row: { kind: 'record', record: caseyRecord, seed: 'hubspot:portal-123:contact-12' }, stage: 'customer',
      name: 'Casey Morgan' },
    { row: { kind: 'record', seed: 'hubspot:portal-123:contact-40', record: { key: key('contact-40'),
      displayName: 'Jordan Lee', lifecycle: 'Lead', fetchedAt: now, emails: ['jordan@northwind.example'], phones: [] } },
    stage: 'lead', name: 'Jordan Lee' },
  ]
  const suggestion = {
    id: uuid(30), kind: 'link', status: 'open', teamId: base.ids.team, contact: unlinked[0], other: null,
    record: caseyRecord, canAct: true, firstSeenAt: now, lastEvaluatedAt: now, resolution: null, resolvedAt: null,
    evidence: [{ kind: 'crm_email', identityId: base.ids.identity, authorityId: uuid(31), providerRecordId: 'contact-12' }],
  }
  const reads = []
  const creates = []
  const assignments = []
  const preview = Promise.withResolvers()
  const dismissed = Promise.withResolvers()
  const page = (rows, limit) => ({ rows: rows.slice(0, limit),
    meta: { hasMore: rows.length > limit, nextCursor: null, prevCursor: null, total: rows.length } })
  return {
    ...base, assignments, creates, reads, preview, dismissed,
    async respond(route, request) {
      const url = new URL(request.url())
      const { pathname, searchParams } = url
      const method = request.method()
      if (pathname === '/api/v1/comms/contacts/counts') return json(route, { all: 10, unlinked: unlinked.length, suggestions: 1 })
      if (pathname === '/api/v1/comms/contacts' && method === 'GET') {
        const view = searchParams.get('view') ?? 'people'
        const q = (searchParams.get('q') ?? '').toLowerCase()
        const limit = Number(searchParams.get('limit') ?? 25)
        reads.push({ view, q, stage: searchParams.get('stage'), limit, sort: searchParams.get('sort') })
        if (view === 'unlinked') {
          if (q === 'jordan') await preview.promise
          const rows = unlinked.filter((row) => row.label.toLowerCase().includes(q))
          if (searchParams.get('sort') === 'name') rows.sort((a, b) => a.label.localeCompare(b.label))
          return json(route, page(rows.map((row) => ({ ...row, kind: 'contact' })), limit))
        }
        const stage = searchParams.get('stage')
        return json(route, page(people.filter((row) => (!stage || row.stage === stage)
          && row.name.toLowerCase().includes(q)).map((row) => row.row), limit))
      }
      if (pathname === '/api/v1/comms/contact-suggestions') {
        const rows = searchParams.get('status') === 'dismissed' ? [] : [suggestion]
        if (searchParams.get('status') === 'dismissed') await dismissed.promise
        return json(route, { rows, page: 1, pageCount: 1, total: rows.length })
      }
      // Create person: the new record, then each of the contact's addresses linked to it.
      if (pathname.startsWith('/api/v1/comms/crm-records/contacts/') && pathname.endsWith('/records') && method === 'POST') {
        creates.push(request.postDataJSON())
        return json(route, { state: 'done', recordId: 'created-21' })
      }
      if (pathname === `/api/v1/comms/contacts/${base.ids.contact}` && method === 'GET') {
        const assigned = assignments.at(-1)?.target ?? null
        return json(route, { status: 'ready', contact: {
          ...unlinked[0], revision: 1 + assignments.length, canAct: true, suggestions: [], merges: [],
          identities: [{ id: base.ids.identity, provider: 'email', providerScope: '', senderKey: 'casey@acme.example',
            senderLabel: 'Casey Morgan', handle: null, endpoints,
            assignment: assigned ? { ...assigned, status: 'ready', label: 'Casey Morgan' } : null,
            firstSeenAt: hoursAgo(90), lastSeenAt: hoursAgo(1) }],
        } })
      }
      if (pathname.endsWith('/assignment') && method === 'PUT') {
        const body = request.postDataJSON()
        assignments.push(body)
        return json(route, { contactId: base.ids.contact, identityId: base.ids.identity,
          revision: 1 + assignments.length,
          target: { ...body.target, status: 'ready', label: 'Casey Morgan' } })
      }
      // Where Create person lands: the new person's page, read here only as far as it asks.
      if (pathname.endsWith('/created-21') && pathname.startsWith('/api/v1/comms/crm-records/')) {
        return json(route, { schema: contactCrmSchema(base.ids.team, 'objects'),
          record: { id: 'created-21', displayName: 'Casey Morgan', version: '1', values: { firstname: 'Casey Morgan' },
            redactedKeys: [] } })
      }
      if (pathname.endsWith('/relations/pending')) return json(route, null)
      return base.respond(route, request)
    },
  }
}

const shotAt = (page, shots, name, width) => page.screenshot({ path: join(shots, `people-${name}-${width}.png`), fullPage: true })

/** Whether the page scrolls sideways, which no width may. */
const overflows = (page) => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)

const walkAt = async ({ adminUrl, browser, createCommsFixtures, createPage, shots }, width, height) => {
  const fixture = peopleFixture(createCommsFixtures)
  const { context, page } = await createPage(browser, fixture, width, height)
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  const desk = width >= 768
  const menu = page.getByRole('navigation', { name: 'Clients', exact: true })
  const main = page.getByRole('main')
  try {
    // The menu: People, uncounted, then who is not in the CRM yet, counted.
    await page.goto(`${adminUrl}/comms`, { waitUntil: 'domcontentloaded' })
    const people = menu.locator('a[href="/comms/customers?view=people"]')
    await people.waitFor()
    assert(!/\d/.test(await people.innerText()), 'People carries a count')
    const waiting = menu.locator('a[href="/comms/customers?view=unlinked"]')
    await waiting.getByText(String(7), { exact: true }).waitFor()
    for (const gone of ['/comms/customers?view=all', '/comms/customers?view=records']) {
      assert(await menu.locator(`a[href="${gone}"]`).count() === 0, `${gone} is still a menu row`)
    }
    await people.click()
    await page.waitForURL((url) => url.searchParams.get('view') === 'people')
    await page.getByRole('heading', { name: crm.contacts.title, exact: true }).waitFor()
    if (desk) assert(await people.getAttribute('aria-current') === 'page', 'People is not the current row')

    // Not in your CRM yet: the newest five, each answered here, and the way to the rest.
    const section = main.getByRole('list', { name: crm.unlinked.title, exact: true })
    await section.waitFor()
    assert(await section.getByRole('listitem').count() === 5, 'Not in your CRM yet does not show the newest five')
    await main.getByRole('link', { name: fill(crm.unlinked.showAll, { count: 7 }), exact: true }).waitFor()
    const casey = section.getByRole('listitem').filter({ hasText: 'casey@acme.example' })
    await casey.getByText(/May be\s*Casey Morgan\s*in HubSpot/).waitFor()
    assert(await section.getByText('Ines Duarte').count() === 0, 'More than five wait above the table')
    // The table: the CRM's people; a person nobody has written as yet says so.
    const table = main.getByRole('table', { name: crm.contacts.tableLabel, exact: true })
    await table.getByRole('link', { name: 'Jordan Lee', exact: true }).waitFor()
    assert(await table.getByRole('columnheader', { name: 'CRM', exact: true }).count() === 0, 'The CRM column is back')
    assert(await table.getByRole('link', { name: 'Dana Whitfield', exact: true }).getAttribute('href')
      === '/comms/customers/hubspot/portal-123/contact-31', 'A linked contact does not open its person')
    await table.getByText(crm.contacts.noChannels).locator('visible=true').first().waitFor()
    await page.mouse.move(width - 10, height - 10)
    await shotAt(page, shots, 'list', width)
    if (!desk) {
      await table.scrollIntoViewIfNeeded()
      await shotAt(page, shots, 'list-table', width)
    }
    assert(!(await overflows(page)), `People overflows at ${width}px`)

    // The table and the decision to Link or Create person must match the same search.
    try {
      await main.getByRole('searchbox', { name: crm.contacts.search, exact: true }).fill('jordan')
      assert(await section.count() === 0, 'Previous unlinked actions survived the search edit')
      assert(await table.getByRole('link', { name: 'Dana Whitfield', exact: true }).count() === 0,
        'The old CRM record was still actionable')
      await page.waitForURL((url) => url.searchParams.get('q') === 'jordan')
      for (const view of ['people', 'unlinked']) {
        await until(() => fixture.reads.some((call) => call.view === view && call.q === 'jordan'),
          `Search missing from ${view}`)
      }
      await table.getByRole('link', { name: 'Jordan Lee', exact: true }).waitFor()
      assert(await section.count() === 0, 'Previous Link or Create actions returned beside a new CRM result')
    } finally {
      fixture.preview.resolve()
    }
    await section.waitFor({ state: 'detached' })
    await table.getByRole('link', { name: 'Dana Whitfield', exact: true }).waitFor({ state: 'detached' })
    await main.getByRole('searchbox', { name: crm.contacts.search, exact: true }).fill('')
    await section.waitFor()

    // Create person: the contact's name, its own words, and the new person's page once linked.
    await casey.getByRole('button', { name: fill(crm.lists.rowAction, { action: crm.unlinked.create, name: 'Casey Morgan' }),
      exact: true }).click()
    const dialog = page.getByRole('dialog', { name: crm.unlinked.create, exact: true })
    await dialog.getByText(fill(crm.unlinked.createLead, { name: 'Casey Morgan' }), { exact: true }).waitFor()
    const name = dialog.getByLabel(/^Name\s*\*?$/)
    assert(await name.inputValue() === 'Casey Morgan', 'Create person did not start from the contact\'s name')
    await shotAt(page, shots, 'create-person', width)
    await dialog.getByRole('button', { name: crm.unlinked.create, exact: true }).click()
    await page.waitForURL((url) => url.pathname.endsWith('/created-21'))
    assert(fixture.creates.length === 1 && fixture.creates[0].values.firstname === 'Casey Morgan',
      'The person was not created with the contact\'s name')
    const [assigned] = fixture.assignments
    assert(fixture.assignments.length === 1 && assigned.expectedTarget === null && assigned.target.kind === 'person'
      && assigned.target.recordId === 'created-21' && assigned.target.objectId === '0-1',
    `Casey's address was not linked to the new person: ${JSON.stringify(fixture.assignments)}`)

    // Link opens the contact on its link dialog.
    await page.goto(`${adminUrl}/comms/customers?view=people`, { waitUntil: 'domcontentloaded' })
    await section.getByRole('link', { name: fill(crm.lists.rowAction, { action: crm.unlinked.link, name: 'Priya Shah' }),
      exact: true }).click()
    await page.waitForURL((url) => url.pathname === `/comms/customers/${'cccccccc-cccc-4ccc-8ccc-000000000002'}`
      && url.searchParams.get('link') === '1')

    // The whole list: the same table, searched and sorted here, each row answered as above.
    await page.goto(`${adminUrl}/comms/customers?view=people`, { waitUntil: 'domcontentloaded' })
    await main.getByRole('link', { name: fill(crm.unlinked.showAll, { count: 7 }), exact: true }).click()
    await page.waitForURL((url) => url.searchParams.get('view') === 'unlinked')
    await page.getByRole('heading', { name: crm.unlinked.title, exact: true }).waitFor()
    const whole = main.getByRole('table', { name: crm.unlinked.title, exact: true })
    await whole.getByRole('link', { name: 'Ines Duarte', exact: true }).waitFor()
    await whole.getByText(/May be\s*Casey Morgan\s*in HubSpot/).waitFor()
    if (desk) {
      assert(await waiting.getAttribute('aria-current') === 'page', 'Not in your CRM yet is not the current row')
      await whole.getByRole('button', { name: fill(crm.lists.rowAction, { action: crm.unlinked.create, name: 'Robin Novák' }),
        exact: true }).waitFor()
    }
    await main.getByRole('combobox', { name: crm.contacts.sort.label, exact: true }).selectOption('name')
    await page.waitForURL((url) => url.searchParams.get('sort') === 'name')
    await until(() => fixture.reads.some((call) => call.view === 'unlinked' && call.sort === 'name'),
      'The unlinked sort was not sent')
    await shotAt(page, shots, 'unlinked', width)
    assert(!(await overflows(page)), `Not in your CRM yet overflows at ${width}px`)

    // A lifecycle stage of People, folded under it in the menu, with nobody waiting above it.
    await page.goto(`${adminUrl}/comms/customers?view=people`, { waitUntil: 'domcontentloaded' })
    if (!desk) await page.goto(`${adminUrl}/comms`, { waitUntil: 'domcontentloaded' })
    const fold = menu.getByRole('button', { name: comms.menu.expandPeople, exact: true })
    await fold.waitFor()
    assert(await fold.getAttribute('aria-expanded') === 'false', 'People\'s stages do not start folded')
    await fold.click()
    const lead = menu.locator('a[href^="/comms/customers?view=people&stage=lead"]')
    await lead.click()
    await page.waitForURL((url) => url.searchParams.get('stage') === 'lead')
    await main.getByRole('link', { name: 'Jordan Lee', exact: true }).waitFor()
    // Nobody waits above a stage: the section leaves as the stage arrives.
    await main.getByRole('list', { name: crm.unlinked.title, exact: true }).waitFor({ state: 'detached' })
    if (desk) assert(await lead.getAttribute('aria-current') === 'page', 'The stage is not the current row')

    // People's older addresses open People.
    for (const older of ['all', 'records']) {
      await page.goto(`${adminUrl}/comms/customers?view=${older}`, { waitUntil: 'domcontentloaded' })
      await page.getByRole('heading', { name: crm.contacts.title, exact: true }).waitFor()
      await main.getByRole('list', { name: crm.unlinked.title, exact: true }).waitFor()
      if (desk) assert(await people.getAttribute('aria-current') === 'page', `view=${older} does not open People`)
    }
    // Do not offer Link or Dismiss for an open suggestion under Dismissed.
    await page.goto(`${adminUrl}/comms/customers?view=suggestions`, { waitUntil: 'domcontentloaded' })
    const suggestion = main.getByRole('group', { name: fill(crm.suggestions.groupLink, {
      a: 'Casey Morgan', b: 'Casey Morgan',
    }), exact: true })
    const selectStatus = async name => {
      const radio = main.getByRole('radio', { name, exact: true })
      if (await radio.isVisible()) return radio.click()
      await main.getByRole('button', { name: crm.suggestions.tabs.label, exact: true }).click()
      await page.getByRole('option', { name, exact: true }).click()
    }
    await suggestion.getByRole('button', { name: crm.suggestions.link, exact: true }).waitFor()
    try {
      await Promise.all([
        page.waitForRequest(request => {
          const url = new URL(request.url())
          return url.pathname === '/api/v1/comms/contact-suggestions' && url.searchParams.get('status') === 'dismissed'
        }),
        selectStatus(crm.suggestions.tabs.dismissed),
      ])
      assert(await suggestion.count() === 0, 'An open suggestion was actionable while Dismissed loaded')
      assert(await main.getByText(crm.suggestions.emptyDismissed, { exact: true }).count() === 0,
        'Dismissed was shown as empty before it answered')
    } finally {
      fixture.dismissed.resolve()
    }
    await main.getByText(crm.suggestions.emptyDismissed, { exact: true }).waitFor()
    await selectStatus(crm.suggestions.tabs.open)
    await suggestion.waitFor()
    assert(errors.length === 0, `People browser errors at ${width}px: ${errors.join('\n')}`)
  } catch (error) {
    await shotAt(page, shots, 'failed', width)
    process.stderr.write(`People failed at ${width}px on ${page.url()}: ${errors.join('; ')}\n`)
    throw error
  } finally {
    await context.close()
  }
}

export const walkPeopleList = async (input) => {
  for (const [width, height] of [[1280, 900], [390, 844]]) await walkAt(input, width, height)
}
