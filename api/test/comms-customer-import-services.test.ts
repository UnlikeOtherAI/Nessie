import assert from 'node:assert/strict'
import test from 'node:test'
import { createHubSpotSource, listHubSpotContactLists } from '../src/services/comms/import-sources/hubspot.js'
import { requestImportSource, type ImportSourceFetch } from '../src/services/comms/import-sources/http.js'
import { createLinkedinSource, exchangeLinkedinCode, linkedinAuthorizeUrl } from '../src/services/comms/import-sources/linkedin.js'
import { createMailchimpSource, exchangeMailchimpCode, listMailchimpAudiences, mailchimpAuthorizeUrl,
} from '../src/services/comms/import-sources/mailchimp.js'
import { errorCode } from './comms-customer-import-db-fixture.js'

/**
 * The three services an import reads people from, against recorded answers in
 * the shapes their documentation gives
 * (docs/plans/2026-10-13-add-contacts-source-apis.md). No request leaves the
 * process; what is asserted is what would be sent and what is made of the
 * answer.
 */
type Call = { method: string; url: URL; headers: Record<string, string>; body: string | null }
type Answer = { status?: number; json?: unknown; text?: string }

const recorded = (answer: (call: Call) => Answer) => {
  const calls: Call[] = []
  const fetchImpl = (async (url: URL, init?: RequestInit, options?: { credentialsPresent?: boolean; maxRedirects?: number }) => {
    // Every request carries a credential, so none may follow a redirect.
    assert.deepEqual(options, { credentialsPresent: true, maxRedirects: 0 })
    const call = { method: init?.method ?? 'GET', url: new URL(url), headers: init?.headers as Record<string, string>,
      body: typeof init?.body === 'string' ? init.body : null }
    calls.push(call)
    const reply = answer(call)
    return new Response(reply.text ?? JSON.stringify(reply.json ?? {}), { status: reply.status ?? 200 })
  }) as unknown as ImportSourceFetch
  return { calls, fetchImpl }
}
const path = (call: Call) => `${call.method} ${call.url.host}${call.url.pathname}`
const closer = () => { const state = { closed: 0 }; return { state, close: async () => { state.closed += 1 } } }

test('the transport dials https on a named host only, and answers a status without judging it', async () => {
  const service = recorded(() => ({ status: 404, text: 'not json' }))
  const ask = (url: string) => requestImportSource({ url: new URL(url), hosts: ['api.example.test'], fetchImpl: service.fetchImpl })
  await assert.rejects(ask('http://api.example.test/people'), errorCode('IMPORT_REMOTE_FAILED'))
  await assert.rejects(ask('https://evil-api.example.test/people'), errorCode('IMPORT_REMOTE_FAILED'))
  await assert.rejects(ask('https://api.example.test.evil.test/people'), errorCode('IMPORT_REMOTE_FAILED'))
  assert.equal(service.calls.length, 0)
  assert.deepEqual(await ask('https://api.example.test/people'), { status: 404, json: null })
  const down = recorded(() => { throw new Error('socket hang up') })
  await assert.rejects(requestImportSource({ url: new URL('https://api.example.test/'), hosts: ['api.example.test'], fetchImpl: down.fetchImpl }),
    errorCode('IMPORT_REMOTE_FAILED'))
})

const mailchimpAccount = (answer: (call: Call) => Answer) => {
  const service = recorded(answer)
  return { ...service, account: { accessToken: 'mc-token', dataCenter: 'us6', fetchImpl: service.fetchImpl } }
}

test('Mailchimp: the sign-in is traded for a token and the data centre the account lives on', async () => {
  const authorize = new URL(mailchimpAuthorizeUrl({ clientId: 'client-1', redirectUri: 'https://api.example.test/cb', state: 'state-1' }))
  assert.equal(`${authorize.origin}${authorize.pathname}`, 'https://login.mailchimp.com/oauth2/authorize')
  assert.deepEqual(Object.fromEntries(authorize.searchParams),
    { response_type: 'code', client_id: 'client-1', redirect_uri: 'https://api.example.test/cb', state: 'state-1' })

  const service = recorded((call) => call.url.pathname.endsWith('/token')
    ? { json: { access_token: 'mc-token', expires_in: 0, scope: null } }
    : { json: { dc: 'us6', accountname: 'Acme Newsletters', login: { email: 'owner@acme.test' }, api_endpoint: 'https://us6.api.mailchimp.com' } })
  const grant = await exchangeMailchimpCode({ clientId: 'client-1', clientSecret: 'shh', redirectUri: 'https://api.example.test/cb',
    code: 'code-1', fetchImpl: service.fetchImpl })
  assert.deepEqual(grant, { accessToken: 'mc-token', dataCenter: 'us6', account: 'Acme Newsletters' })
  assert.deepEqual(service.calls.map(path), ['POST login.mailchimp.com/oauth2/token', 'GET login.mailchimp.com/oauth2/metadata'])
  assert.deepEqual(Object.fromEntries(new URLSearchParams(service.calls[0]!.body!)), { grant_type: 'authorization_code',
    client_id: 'client-1', client_secret: 'shh', redirect_uri: 'https://api.example.test/cb', code: 'code-1' })
  assert.equal(service.calls[0]!.headers['Content-Type'], 'application/x-www-form-urlencoded')
  // Mailchimp's metadata endpoint takes the token under its own `OAuth` scheme.
  assert.equal(service.calls[1]!.headers.Authorization, 'OAuth mc-token')

  // A data centre becomes a hostname, so anything that is not one of Mailchimp's is refused.
  for (const dc of ['us6.evil.test', 'us6/../x', '', 6]) {
    const hostile = recorded((call) => call.url.pathname.endsWith('/token') ? { json: { access_token: 't' } } : { json: { dc } })
    await assert.rejects(exchangeMailchimpCode({ clientId: 'c', clientSecret: 's', redirectUri: 'https://a.test/cb', code: 'x',
      fetchImpl: hostile.fetchImpl }), errorCode('IMPORT_REMOTE_FAILED'))
  }
  const refused = recorded(() => ({ status: 400, json: { error: 'invalid_grant' } }))
  await assert.rejects(exchangeMailchimpCode({ clientId: 'c', clientSecret: 's', redirectUri: 'https://a.test/cb', code: 'x',
    fetchImpl: refused.fetchImpl }), errorCode('IMPORT_REMOTE_FAILED'))
  assert.equal(refused.calls.length, 1)
})

test('Mailchimp: audiences, then members a page at a time under the audience’s own field names', async () => {
  const members = [
    { email_address: 'jana@example.test', status: 'subscribed', merge_fields: { FNAME: 'Jana', LNAME: 'Nováková', PHONE: '+420605123456',
      ADDRESS: { addr1: 'Dlouhá 1', city: 'Praha' }, AGE: 41 } },
    { email_address: 'gone@example.test', status: 'cleaned', merge_fields: { FNAME: 'Gone' } },
    { email_address: 'left@example.test', status: 'archived', merge_fields: { FNAME: 'Left' } },
    { email_address: 'taro@example.test', status: 'unsubscribed', merge_fields: { FNAME: '太郎', LNAME: '', PHONE: '' } },
  ]
  const { calls, account } = mailchimpAccount((call) => {
    const at = call.url.pathname
    if (at === '/3.0/lists') {
      return { json: { lists: [{ id: 'a1b2c3', name: 'Newsletter', stats: { member_count: 4 } }, { id: 'no name', name: 'Bad id' },
        { id: 'd4e5f6', stats: {} }] } }
    }
    if (at === '/3.0/lists/a1b2c3') return { json: { name: 'Newsletter', stats: { member_count: 4 } } }
    if (at.endsWith('/merge-fields')) {
      return { json: { merge_fields: [{ tag: 'FNAME', name: 'Křestní jméno', type: 'text' }, { tag: 'LNAME', name: 'Last Name', type: 'text' },
        { tag: 'ADDRESS', name: 'Address', type: 'address' }, { tag: 'PHONE', name: 'Phone Number', type: 'phone' },
        { tag: 'AGE', name: 'Age', type: 'number' }] } }
    }
    const offset = Number(call.url.searchParams.get('offset'))
    return { json: { members: offset === 0 ? members.slice(0, 3) : members.slice(3), total_items: 4 } }
  })
  assert.deepEqual(await listMailchimpAudiences(account), [{ id: 'a1b2c3', name: 'Newsletter', count: 4 }, { id: 'd4e5f6', name: 'd4e5f6', count: null }])
  assert.equal(calls[0]!.url.host, 'us6.api.mailchimp.com'); assert.equal(calls[0]!.headers.Authorization, 'Bearer mc-token')

  const done = closer()
  const source = createMailchimpSource({ ...account, audienceId: 'a1b2c3', close: done.close })
  const opened = await source.open()
  // An address is several parts and a cell holds one value, so that field stays with Mailchimp.
  assert.deepEqual(opened, { label: 'Newsletter', headers: ['Email', 'Křestní jméno', 'Last Name', 'Phone Number', 'Age'],
    fields: ['email_address', 'FNAME', 'LNAME', 'PHONE', 'AGE'], cursor: '0' })
  const first = await source.page({ cursor: opened.cursor!, fields: opened.fields })
  // People who can no longer be written to are left behind; an unsubscribed person is still a contact.
  assert.deepEqual(first, { rows: [['jana@example.test', 'Jana', 'Nováková', '+420605123456', '41']], cursor: '3' })
  const second = await source.page({ cursor: first.cursor!, fields: opened.fields })
  assert.deepEqual(second, { rows: [['taro@example.test', '太郎', '', '', null]], cursor: null })
  const page = calls.find((call) => call.url.pathname.endsWith('/members'))!
  assert.equal(page.url.searchParams.get('count'), '500')
  await source.close(); assert.equal(done.state.closed, 1)

  assert.throws(() => createMailchimpSource({ ...account, audienceId: '../lists', close: done.close }), errorCode('INVALID_SOURCE'))
  const empty = mailchimpAccount((call) => call.url.pathname.endsWith('/merge-fields') ? { json: { merge_fields: [] } }
    : { json: { name: 'Empty', stats: { member_count: 0 } } })
  assert.equal((await createMailchimpSource({ ...empty.account, audienceId: 'a1', close: done.close }).open()).cursor, null)
})

test('Mailchimp: an ended sign-in, a busy service and a broken answer each say what to do', async () => {
  for (const [status, code] of [[401, 'IMPORT_REMOTE_UNAUTHORIZED'], [403, 'IMPORT_REMOTE_UNAUTHORIZED'], [429, 'IMPORT_REMOTE_BUSY'],
    [404, 'IMPORT_REMOTE_FAILED'], [500, 'IMPORT_REMOTE_FAILED']] as const) {
    const { account } = mailchimpAccount(() => ({ status, json: { detail: 'Your API key may be invalid' } }))
    await assert.rejects(listMailchimpAudiences(account), errorCode(code))
  }
  const { account } = mailchimpAccount(() => ({ text: '<html>maintenance</html>' }))
  await assert.rejects(listMailchimpAudiences(account), errorCode('IMPORT_REMOTE_FAILED'))
  const source = createMailchimpSource({ ...account, audienceId: 'a1', close: async () => undefined })
  await assert.rejects(source.page({ cursor: '-1', fields: ['email_address'] }), errorCode('IMPORT_REMOTE_FAILED'))
})

test('LinkedIn: a member’s consent, then their connections a page at a time until LinkedIn says there are no more', async () => {
  const authorize = new URL(linkedinAuthorizeUrl({ clientId: 'client-2', redirectUri: 'https://api.example.test/cb', state: 'state-2' }))
  assert.equal(`${authorize.origin}${authorize.pathname}`, 'https://www.linkedin.com/oauth/v2/authorization')
  assert.equal(authorize.searchParams.get('scope'), 'r_dma_portability_3rd_party')
  assert.equal(authorize.searchParams.get('state'), 'state-2')

  const token = recorded(() => ({ json: { access_token: 'li-token', expires_in: 5183999 } }))
  assert.deepEqual(await exchangeLinkedinCode({ clientId: 'client-2', clientSecret: 'shh', redirectUri: 'https://api.example.test/cb',
    code: 'code-2', fetchImpl: token.fetchImpl }), { accessToken: 'li-token' })
  assert.equal(path(token.calls[0]!), 'POST www.linkedin.com/oauth/v2/accessToken')
  const denied = recorded(() => ({ status: 401, json: { error: 'invalid_client' } }))
  await assert.rejects(exchangeLinkedinCode({ clientId: 'c', clientSecret: 's', redirectUri: 'https://a.test/cb', code: 'x',
    fetchImpl: denied.fetchImpl }), errorCode('IMPORT_REMOTE_UNAUTHORIZED'))

  const pages = [
    // The keys LinkedIn's export file heads its columns with, and the same fields spelled as an API usually spells them.
    [{ 'First Name': 'Jana', 'Last Name': 'Nováková', URL: 'https://www.linkedin.com/in/jana', 'Email Address': 'jana@example.test',
      Company: 'Acme s.r.o.', Position: 'CTO', 'Connected On': '02 Jan 2024' }],
    [{ firstName: '太郎', lastName: '山田', url: 'https://www.linkedin.com/in/taro', company: '例の会社', position: '営業部長',
      connectedOn: '2024-03-04', unknown: { nested: true } }, 'not a record'],
  ]
  const service = recorded((call) => {
    const start = Number(call.url.searchParams.get('start'))
    if (start >= pages.length) return { status: 404, json: { message: 'No data found for this memberId' } }
    return { json: { paging: { start, count: 10, links: start + 1 < pages.length + 1 ? [{ rel: 'next', href: '/x' }] : [] },
      elements: [{ snapshotDomain: 'CONNECTIONS', snapshotData: pages[start] }] } }
  })
  const done = closer()
  const source = createLinkedinSource({ accessToken: 'li-token', fetchImpl: service.fetchImpl, close: done.close })
  const opened = await source.open()
  assert.deepEqual(opened.headers, ['First Name', 'Last Name', 'URL', 'Email Address', 'Company', 'Position', 'Connected On'])
  const first = await source.page({ cursor: opened.cursor!, fields: opened.fields })
  assert.deepEqual(first, { rows: [['Jana', 'Nováková', 'https://www.linkedin.com/in/jana', 'jana@example.test', 'Acme s.r.o.', 'CTO',
    '02 Jan 2024']], cursor: '1' })
  const second = await source.page({ cursor: first.cursor!, fields: opened.fields })
  // Most connections share no email address; a value that is not text is no value.
  assert.deepEqual(second, { rows: [['太郎', '山田', 'https://www.linkedin.com/in/taro', null, '例の会社', '営業部長', '2024-03-04']], cursor: '2' })
  assert.deepEqual(await source.page({ cursor: second.cursor!, fields: opened.fields }), { rows: [], cursor: null })
  const call = service.calls[0]!
  assert.equal(`${call.url.host}${call.url.pathname}`, 'api.linkedin.com/rest/memberSnapshotData')
  assert.deepEqual(Object.fromEntries(call.url.searchParams), { q: 'criteria', domain: 'CONNECTIONS', start: '0' })
  assert.equal(call.headers.Authorization, 'Bearer li-token'); assert.equal(call.headers['Linkedin-Version'], '202312')

  // A member outside the EEA and Switzerland is refused by LinkedIn itself, and told to connect again or use the file.
  const outside = recorded(() => ({ status: 403, json: { message: 'Not enough permissions' } }))
  await assert.rejects(createLinkedinSource({ accessToken: 't', fetchImpl: outside.fetchImpl, close: done.close })
    .page({ cursor: '0', fields: opened.fields }), errorCode('IMPORT_REMOTE_UNAUTHORIZED'))
})

test('HubSpot: every contact, or one list’s members read as ids and then as contacts', async () => {
  const contact = (id: string, properties: Record<string, string | null>) => ({ id, properties })
  const service = recorded((call) => {
    const at = call.url.pathname
    if (at === '/crm/v3/lists/search') {
      return { json: { lists: [{ listId: '12', name: 'Customers', additionalProperties: { hs_list_size: '2' } },
        { listId: 'bad id', name: 'Skipped' }, { listId: '13', name: 'Unsized' }] } }
    }
    if (at === '/crm/v3/lists/12') return { json: { list: { listId: '12', name: 'Customers' } } }
    if (at === '/crm/v3/lists/12/memberships') {
      return call.url.searchParams.get('after')
        ? { json: { results: [] } }
        : { json: { results: [{ recordId: '501' }, { recordId: '502' }], paging: { next: { after: 'NTAy' } } } }
    }
    if (at === '/crm/v3/objects/contacts/batch/read') {
      return { json: { results: [contact('501', { firstname: 'Jana', lastname: 'Nováková', email: 'jana@example.test', phone: null }),
        contact('502', { firstname: '太郎', email: 'taro@example.test', company: '例の会社' })] } }
    }
    return call.url.searchParams.get('after')
      ? { json: { results: [contact('3', { firstname: 'Marek', mobilephone: '+420777000111' })] } }
      : { json: { results: [contact('1', { firstname: 'Jana', email: 'jana@example.test', jobtitle: 'CTO' })], paging: { next: { after: '2' } } } }
  })
  const connection = { accessToken: 'hs-token', fetchImpl: service.fetchImpl }
  assert.deepEqual(await listHubSpotContactLists(connection),
    [{ id: '12', name: 'Customers', count: 2 }, { id: '13', name: 'Unsized', count: null }])
  assert.deepEqual(JSON.parse(service.calls[0]!.body!), { objectTypeId: '0-1', count: 200, offset: 0, additionalProperties: ['hs_list_size'] })
  assert.equal(service.calls[0]!.headers.Authorization, 'Bearer hs-token')

  const everyone = createHubSpotSource({ ...connection, listId: null })
  const opened = await everyone.open()
  assert.deepEqual(opened.headers, ['First name', 'Last name', 'Email', 'Phone', 'Mobile phone', 'Company', 'Job title'])
  assert.equal(opened.label, null); assert.ok(opened.cursor)
  const first = await everyone.page({ cursor: opened.cursor!, fields: opened.fields })
  assert.deepEqual(first, { rows: [['Jana', null, 'jana@example.test', null, null, null, 'CTO']], cursor: '2' })
  assert.deepEqual(await everyone.page({ cursor: first.cursor!, fields: opened.fields }),
    { rows: [['Marek', null, null, null, '+420777000111', null, null]], cursor: null })
  const all = service.calls.filter((call) => call.url.pathname === '/crm/v3/objects/contacts')
  assert.equal(all[0]!.url.searchParams.get('properties'), 'firstname,lastname,email,phone,mobilephone,company,jobtitle')
  assert.equal(all[0]!.url.searchParams.get('after'), null); assert.equal(all[1]!.url.searchParams.get('after'), '2')

  const list = createHubSpotSource({ ...connection, listId: '12' })
  const listed = await list.open()
  assert.equal(listed.label, 'Customers')
  const members = await list.page({ cursor: listed.cursor!, fields: listed.fields })
  assert.deepEqual(members, { rows: [['Jana', 'Nováková', 'jana@example.test', null, null, null, null],
    ['太郎', null, 'taro@example.test', null, null, '例の会社', null]], cursor: 'NTAy' })
  assert.deepEqual(await list.page({ cursor: members.cursor!, fields: listed.fields }), { rows: [], cursor: null })
  const batch = service.calls.find((call) => call.url.pathname.endsWith('/batch/read'))!
  assert.deepEqual(JSON.parse(batch.body!).inputs, [{ id: '501' }, { id: '502' }])
  assert.throws(() => createHubSpotSource({ ...connection, listId: '12/../../owners' }), errorCode('INVALID_SOURCE'))
})

test('HubSpot: a revoked connection, a rate limit and a list that is gone each say what to do', async () => {
  for (const [status, code] of [[401, 'IMPORT_REMOTE_UNAUTHORIZED'], [403, 'IMPORT_REMOTE_UNAUTHORIZED'], [429, 'IMPORT_REMOTE_BUSY'],
    [404, 'IMPORT_REMOTE_FAILED'], [500, 'IMPORT_REMOTE_FAILED']] as const) {
    const service = recorded(() => ({ status, json: { message: 'no' } }))
    await assert.rejects(listHubSpotContactLists({ accessToken: 'hs-token', fetchImpl: service.fetchImpl }), errorCode(code))
  }
  const down = recorded(() => { throw new Error('ECONNRESET') })
  await assert.rejects(createHubSpotSource({ accessToken: 'hs-token', fetchImpl: down.fetchImpl, listId: null })
    .page({ cursor: 'start', fields: ['email'] }), errorCode('IMPORT_REMOTE_FAILED'))
})
