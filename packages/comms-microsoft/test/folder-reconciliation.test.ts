import assert from 'node:assert/strict'
import test from 'node:test'
import type { ConnectorConnectionContext } from '@nessie/comms-connect'
import { MicrosoftGraphClient } from '../src/client.js'
import { decodeMicrosoftDeltaCursor, runMicrosoftIncrementalSync } from '../src/sync.js'

const now = Date.parse('2026-10-13T08:00:00Z')
const iso = (offset = 0) => new Date(now + offset).toISOString()
const base = 'https://graph.microsoft.com/v1.0/me/mailFolders'
const connection: ConnectorConnectionContext = {
  id: 'fixture', provider: 'microsoft', organizationId: 'organization', ownerUserId: 'owner',
  externalUserId: 'owner@example.test', externalTenantId: 'tenant',
  credential: { accessToken: 'synthetic-token', scopes: ['Mail.Read'] },
}
const fixture = (handler: (url: string) => unknown, clock = () => now) => {
  const fetch = async (url: string) => ({ ok: true, status: 200, text: async () => '', json: async () =>
    url.includes('/junkemail?') ? { id: 'junk' } : url.includes('/deleteditems?') ? { id: 'deleted' }
      : url.includes('/sentitems?') ? { id: 'sent' } : handler(url) })
  const deps = { clientId: 'fixture', fetch, now: clock }
  const client = new MicrosoftGraphClient(deps)
  return { run: (checkpoint: Parameters<typeof runMicrosoftIncrementalSync>[3]) =>
    runMicrosoftIncrementalSync(client, deps, connection, checkpoint) }
}

test('native delta discovery includes nested folders and excluded folders without replaying historic mail', async () => {
  const fixtureMail = fixture((url) => {
    if (url.includes('/mailFolders?')) return { value: [{ id: 'parent', childFolderCount: 1 }] }
    if (url.includes('/parent/childFolders')) return { value: [
      { id: 'nested' }, { id: 'junk', wellKnownName: 'junkemail' },
    ] }
    const folder = new URL(url).pathname.split('/').at(-3)
    assert.equal(new URL(url).searchParams.get('$filter'), `receivedDateTime ge ${iso()}`)
    return { value: [{ id: `${folder}-old`, receivedDateTime: iso(-1) },
      { id: `${folder}-new`, receivedDateTime: iso(1), parentFolderId: folder }],
    '@odata.deltaLink': `${base}/${folder}/messages/delta?token=baseline` }
  })
  let checkpoint = {}
  const arrivals = []
  for (let page = 0; page < 3; page += 1) {
    const result = await fixtureMail.run(checkpoint)
    arrivals.push(...result.events)
    checkpoint = result.checkpoint
  }
  assert.deepEqual(arrivals.map((event) => event.messageId), ['parent-new', 'nested-new', 'junk-new'])
  assert.deepEqual(arrivals[2]?.mailExcludedFolderIds, ['junk'])
  assert.equal(arrivals[2]?.automationExcluded, true, 'policy, not discovery, owns excluded automation')
})

test('cycle reconciliation preserves opaque live cursors and baselines new folders across all continuation pages', async () => {
  let clock = now
  const oldLink = `${base}/inbox/messages/delta?token=existing`
  const newLink = `${base}/new/messages/delta?skip=new-page`
  const oldNext = `${base}/inbox/messages/delta?token=updated`
  const newDelta = `${base}/new/messages/delta?token=new-baseline`
  const calls: string[] = []
  const fixtureMail = fixture((url) => {
    calls.push(url)
    if (url.includes('/mailFolders?')) {
      clock += 10_000
      return { value: [{ id: 'inbox' }, { id: 'new' }] }
    }
    if (url === oldLink || url === oldNext) return { value: [], '@odata.deltaLink': oldNext }
    if (url === newLink) return { value: [{ id: 'older-on-page', receivedDateTime: iso(-1) },
      { id: 'later-on-page', receivedDateTime: iso(2) }], '@odata.deltaLink': newDelta }
    if (url === newDelta) return { value: [], '@odata.deltaLink': newDelta }
    assert.equal(new URL(url).searchParams.get('$filter'), `receivedDateTime ge ${iso()}`)
    return { value: [{ id: 'historic', receivedDateTime: iso(-1) },
      { id: 'during-discovery', receivedDateTime: iso(1) }], '@odata.nextLink': newLink }
  }, () => clock)
  const initial = { cursor: JSON.stringify({ kind: 'incremental', folderIndex: 0, folders: [
    { id: 'inbox', deltaLink: oldLink }, { id: 'removed', deltaLink: `${base}/removed/messages/delta?old=1` },
  ] }) }
  const first = await fixtureMail.run(initial)
  const folders = decodeMicrosoftDeltaCursor(first.checkpoint.cursor)!.folders
  assert.deepEqual(folders, [{ id: 'inbox', deltaLink: oldNext }, { id: 'new', arrivalSince: iso() }])
  assert.ok(calls.includes(oldLink), 'existing delta cursor is not rewound')
  const second = await fixtureMail.run(first.checkpoint)
  assert.deepEqual(second.events.map((event) => event.messageId), ['during-discovery'])
  const third = await fixtureMail.run(second.checkpoint)
  assert.deepEqual(third.events.map((event) => event.messageId), ['later-on-page'])
  assert.equal(decodeMicrosoftDeltaCursor(third.checkpoint.cursor)!.folders[1]?.arrivalSince, iso())
  const fourth = await fixtureMail.run(third.checkpoint)
  assert.equal(decodeMicrosoftDeltaCursor(fourth.checkpoint.cursor)!.folders[1]?.deltaLink, newDelta)
  assert.equal(decodeMicrosoftDeltaCursor(fourth.checkpoint.cursor)!.folders[1]?.arrivalSince, iso())
  assert.equal(calls.filter((url) => url.includes('/mailFolders?')).length, 2)
  assert.equal(calls.some((url) => url.includes('/removed/')), false)
})

test('an empty incremental folder inventory discovers and baselines newly created folders', async () => {
  const fixtureMail = fixture((url) => url.includes('/mailFolders?') ? { value: [{ id: 'new' }] } : {
    value: [{ id: 'old', receivedDateTime: iso(-1) }, { id: 'new-mail', receivedDateTime: iso(1) }],
    '@odata.deltaLink': `${base}/new/messages/delta?baseline=1`,
  })
  const result = await fixtureMail.run({ cursor: JSON.stringify({ kind: 'incremental', folderIndex: 0, folders: [] }) })
  assert.deepEqual(result.events.map((event) => event.messageId), ['new-mail'])
  assert.equal(decodeMicrosoftDeltaCursor(result.checkpoint.cursor)?.folders[0]?.arrivalSince, iso())
})

test('an in-flight incremental page stays on its exact cursor before any discovery', async () => {
  const pageLink = `${base}/inbox/messages/delta?skip=in-flight`
  const deltaLink = `${base}/inbox/messages/delta?token=completed`
  const calls: string[] = []
  const fixtureMail = fixture((url) => {
    calls.push(url)
    assert.equal(url, pageLink, 'do not discover or rewind an unfinished folder page')
    return { value: [{ id: 'historic', receivedDateTime: iso(-1) },
      { id: 'arrived', receivedDateTime: iso(1) }], '@odata.deltaLink': deltaLink }
  })
  const result = await fixtureMail.run({ cursor: JSON.stringify({ kind: 'incremental', folderIndex: 0,
    folders: [{ id: 'inbox', pageLink, arrivalSince: iso() }] }) })
  assert.deepEqual(calls, [pageLink])
  assert.deepEqual(result.events.map((event) => event.messageId), ['arrived'])
  assert.equal(decodeMicrosoftDeltaCursor(result.checkpoint.cursor)?.folders[0]?.arrivalSince, iso())
  assert.equal(decodeMicrosoftDeltaCursor(result.checkpoint.cursor)?.folders[0]?.deltaLink, deltaLink)
})
