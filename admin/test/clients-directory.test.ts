import assert from 'node:assert/strict'
import test, { mock } from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import { createApiClient } from '@nessie/client-core'
import { CommsEndpointSchema, type DirectoryUpdatedEvent } from '@nessie/schemas'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { refreshClientsDirectory } from '../src/facades/comms/directory'
import { commsContactListKeys } from '../src/facades/comms-contact-lists/keys'
import { connectedMailKeys } from '../src/facades/mail/keys'
import { customerCommsKeys } from '../src/facades/comms/keys'

const id = (n: number) => `84000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const api = createApiClient({ baseUrl: 'http://localhost', token: 'test' })
const admit = (team = id(1)) => activateTeamContent({ apiOrigin: 'http://localhost',
  organizationId: id(2), userId: id(3), teamId: team })
const row = { id: id(4), name: 'Old list', count: 0, consentRequired: false, createdAt: '2026-10-22T12:00:00.000Z' }
const withCache = async (run: (cache: QueryClient) => Promise<void>) => {
  const cache = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } })
  admit()
  try { await run(cache) } finally { mock.restoreAll(); cache.clear(); retireTeamContent() }
}
const reply = (data: unknown, status = 200) => new Response(JSON.stringify(status === 200 ? { data }
  : { error: { code: 'NOT_FOUND', message: 'Missing' } }), { status })

test('Clients list rename, addition and refusal replace precisely one row without any collection read', () => withCache(async (cache) => {
  cache.setQueryData(commsContactListKeys.lists(), [row])
  let value = { ...row, name: 'Jarní hosté' }; let status = 200
  const reads: string[] = []
  mock.method(globalThis, 'fetch', async (url: string) => { reads.push(url); return reply(value, status) })
  await refreshClientsDirectory(cache, api, { kind: 'contact-list', id: row.id })
  assert.equal(cache.getQueryData<typeof row[]>(commsContactListKeys.lists())?.[0]?.name, value.name)
  value = { ...row, id: id(5), name: 'New list' }
  await refreshClientsDirectory(cache, api, { kind: 'contact-list', id: value.id })
  assert.equal(cache.getQueryData<typeof row[]>(commsContactListKeys.lists())?.length, 2)
  status = 404
  await refreshClientsDirectory(cache, api, { kind: 'contact-list', id: row.id })
  assert.deepEqual(cache.getQueryData(commsContactListKeys.lists()), [value])
  assert.deepEqual(reads, [row.id, value.id, row.id].map((value) => `http://localhost/api/comms/contact-lists/${value}`))
}))

test('mail and endpoint additions update their shared menu caches and preserve other rows', () => withCache(async (cache) => {
  const endpoint = CommsEndpointSchema.parse({ id: id(6), teamId: id(1), label: 'SMS account', address: '+1234567',
    provider: 'sms', status: 'active', mailboxConnectionId: null, canRead: true, canReply: true, canSync: false,
    canManage: true, historyComplete: false, historyTruncated: false, activatedAt: null, health: 'healthy',
    syncHealthCode: 'healthy', lastSyncAttemptAt: null, lastSyncedAt: null })
  const mail = { id: id(7), source: 'mailbox', label: 'Private mailbox', address: 'reader@example.test',
    scope: 'personal', status: 'active', canCompose: true, canRead: true, canSend: true }
  cache.setQueryData(customerCommsKeys.endpoints(), { endpoints: [], availableMailboxes: [] })
  cache.setQueryData(connectedMailKeys.accounts(), [])
  mock.method(globalThis, 'fetch', async (url: string) => reply(url.includes('/endpoints/') ? endpoint : { account: mail, availableMailbox: null }))
  await refreshClientsDirectory(cache, api, { kind: 'comms-endpoint', id: endpoint.id })
  await refreshClientsDirectory(cache, api, { kind: 'connected-mail-account', id: mail.id, source: 'mailbox' })
  assert.deepEqual(cache.getQueryData(customerCommsKeys.endpoints()), { endpoints: [endpoint], availableMailboxes: [] })
  assert.deepEqual(cache.getQueryData(connectedMailKeys.accounts()), [mail])
}))

test('one event coalesces subscribers, a newer event repeats the row read, and late old-team replies are ignored', () => withCache(async (cache) => {
  cache.setQueryData(commsContactListKeys.lists(), [row])
  let release!: () => void
  const barrier = new Promise<void>((done) => { release = done })
  let reads = 0
  mock.method(globalThis, 'fetch', async () => { reads += 1; await barrier; return reply({ ...row, name: 'New' }) })
  const change: DirectoryUpdatedEvent = { kind: 'contact-list', id: row.id }
  const first = refreshClientsDirectory(cache, api, change)
  assert.equal(refreshClientsDirectory(cache, api, change), first)
  refreshClientsDirectory(cache, api, { ...change })
  release(); await first
  assert.equal(reads, 2)
  const late = refreshClientsDirectory(cache, api, { ...change })
  admit(id(8))
  cache.setQueryData(commsContactListKeys.lists(), [row])
  await late
  assert.deepEqual(cache.getQueryData(commsContactListKeys.lists()), [row])
}))

test('stage definitions replace menu and dashboard labels without reading CRM records', () => withCache(async (cache) => {
  const metadata = { state: 'ready', teamId: id(1), provider: 'deepcrm', stages: [{ key: 'lead', label: 'Lead' }] }
  cache.setQueryData(customerCommsKeys.stages('', 'viewer'), metadata)
  cache.setQueryData(customerCommsKeys.overviewLifecycle('', 'viewer'), {
    ...metadata, stages: [{ key: 'lead', label: 'Lead', count: 12 }], total: 12,
  })
  mock.method(globalThis, 'fetch', async () => reply({ authority: null,
    stages: { ...metadata, stages: [{ key: 'lead', label: 'Prospect' }, { key: 'new', label: 'New stage' }] } }))
  await refreshClientsDirectory(cache, api, { kind: 'crm-stages', id: id(1) })
  assert.equal(cache.getQueryData<typeof metadata>(customerCommsKeys.stages('', 'viewer'))?.stages[0]?.label, 'Prospect')
  assert.deepEqual(cache.getQueryData<{ stages: unknown[] }>(customerCommsKeys.overviewLifecycle('', 'viewer'))?.stages,
    [{ key: 'lead', label: 'Prospect', count: 12 }, { key: 'new', label: 'New stage', count: 0 }])
}))

test('an initial collection snapshot cannot overwrite a newer directory row', () => withCache(async (cache) => {
  let release!: () => void
  const bootstrap = cache.fetchQuery({ queryKey: commsContactListKeys.lists(), queryFn: () =>
    new Promise<typeof row[]>((done) => { release = () => done([row]) }) })
  mock.method(globalThis, 'fetch', async () => reply({ ...row, name: 'Newer name' }))
  const change = refreshClientsDirectory(cache, api, { kind: 'contact-list', id: row.id })
  release(); await bootstrap; await change
  assert.equal(cache.getQueryData<typeof row[]>(commsContactListKeys.lists())?.[0]?.name, 'Newer name')
}))

test('stage renames repair cached Inbox row chips and preserve the conversation itself', () => withCache(async (cache) => {
  const queue = { pages: [{ conversations: [{ id: id(20), topic: 'Preserved',
    lifecycle: { key: 'lead', label: 'Lead' } }] }], pageParams: [null] }
  cache.setQueryData(customerCommsKeys.conversations({}), queue)
  mock.method(globalThis, 'fetch', async () => reply({ authority: null,
    stages: { state: 'ready', teamId: id(1), provider: 'deepcrm', stages: [{ key: 'lead', label: 'Prospect' }] } }))
  await refreshClientsDirectory(cache, api, { kind: 'crm-stages', id: id(1) })
  const changed = cache.getQueryData<typeof queue>(customerCommsKeys.conversations({}))
  assert.equal(changed?.pages[0]?.conversations[0]?.lifecycle.label, 'Prospect')
  assert.equal(changed?.pages[0]?.conversations[0]?.topic, 'Preserved')
}))


test('a stage hint cannot populate a refused filter naming another team', () => withCache(async (cache) => {
  const foreign = customerCommsKeys.stages(id(99), 'viewer')
  cache.setQueryData(foreign, { state: 'not_configured' })
  mock.method(globalThis, 'fetch', async () => reply({ authority: null,
    stages: { state: 'ready', teamId: id(1), provider: 'deepcrm', stages: [{ key: 'lead', label: 'Prospect' }] } }))
  await refreshClientsDirectory(cache, api, { kind: 'crm-stages', id: id(1) })
  assert.deepEqual(cache.getQueryData(foreign), { state: 'not_configured' })
}))

test('a mailbox row repairs its Add channel choice without reloading endpoints', () => withCache(async (cache) => {
  const mail = { id: id(7), source: 'mailbox', label: 'Changed mailbox', address: 'shared@example.test',
    scope: 'shared', status: 'active', canCompose: true, canRead: true, canSend: true }
  const availableMailbox = { id: mail.id, label: mail.label, address: mail.address, teamId: id(1) }
  cache.setQueryData(connectedMailKeys.accounts(), [])
  cache.setQueryData(customerCommsKeys.endpoints(), { endpoints: [], availableMailboxes: [] })
  let enrolled = false
  const paths: string[] = []
  mock.method(globalThis, 'fetch', async (url: string) => { paths.push(url)
    return reply({ account: null, availableMailbox: enrolled ? null : availableMailbox }) })
  await refreshClientsDirectory(cache, api, { kind: 'connected-mail-account', id: mail.id, source: 'mailbox' })
  assert.deepEqual(cache.getQueryData<{ availableMailboxes: unknown[] }>(customerCommsKeys.endpoints())?.availableMailboxes,
    [availableMailbox])
  enrolled = true
  await refreshClientsDirectory(cache, api, { kind: 'connected-mail-account', id: mail.id, source: 'mailbox' })
  assert.deepEqual(cache.getQueryData<{ availableMailboxes: unknown[] }>(customerCommsKeys.endpoints())?.availableMailboxes, [])
  assert.deepEqual(paths, Array(2).fill(`http://localhost/api/mail/accounts/mailbox/${mail.id}`))
}))

for (const status of [200, 403]) {
  test(`an unavailable stage authority clears cached Inbox labels (${status})`, () => withCache(async (cache) => {
    const key = customerCommsKeys.conversations({})
    const value = { pages: [{ conversations: [{ id: id(20), topic: 'Preserved',
      lifecycle: { key: 'lead', label: 'Lead' } }] }], pageParams: [null] }
    cache.setQueryData(key, value)
    mock.method(globalThis, 'fetch', async () => reply({ authority: null, stages: { state: 'not_configured' } }, status))
    await refreshClientsDirectory(cache, api, { kind: 'crm-stages', id: id(1) })
    assert.equal(cache.getQueryData<typeof value>(key)?.pages[0]?.conversations[0]?.lifecycle, null)
    assert.equal(cache.getQueryData<typeof value>(key)?.pages[0]?.conversations[0]?.topic, 'Preserved')
  }))
}
