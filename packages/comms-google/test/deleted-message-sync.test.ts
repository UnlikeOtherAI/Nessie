import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ConnectorConnectionContext, SyncCheckpoint } from '@nessie/comms-connect'
import { createGoogleConnector } from '../src/connector.js'
import { GmailApiError } from '../src/errors.js'
import type { FetchLike } from '../src/http.js'

const NOW = 1_700_000_000_000
const connection: ConnectorConnectionContext = {
  id: 'connection', organizationId: 'organization', ownerUserId: 'owner', provider: 'google',
  externalTenantId: 'me@example.com', externalUserId: 'me@example.com',
  credential: { accessToken: 'fixture-access', scopes: ['https://www.googleapis.com/auth/gmail.readonly'] },
}
const history = { cursor: JSON.stringify({ historyId: '100' }) }
const recovery = { cursor: JSON.stringify({ kind: 'recovery', historyId: '100',
  arrivalSince: new Date(NOW).toISOString() }) }

const connector = (missingStatus = 404) => {
  const fetch: FetchLike = async (url) => {
    const request = new URL(url)
    let status = 200
    let body: unknown
    if (request.pathname.endsWith('/profile')) body = { historyId: '100' }
    else if (request.pathname.endsWith('/history')) {
      body = request.searchParams.get('pageToken')
        ? { historyId: '300', history: [] }
        : { historyId: '200', nextPageToken: 'history-second', history: [
          { messagesAdded: [{ message: { id: 'gone', threadId: 'gone-thread' } },
            { message: { id: 'new', threadId: 'new-thread' } }] },
          { messagesDeleted: [{ message: { id: 'gone', threadId: 'gone-thread' } }] },
        ] }
    } else if (request.pathname.endsWith('/messages')) {
      body = request.searchParams.get('pageToken') ? { messages: [] }
        : { messages: [{ id: 'gone', threadId: 'gone-thread' }, { id: 'new', threadId: 'new-thread' }],
          nextPageToken: 'list-second' }
    } else if (request.pathname.endsWith('/messages/gone')) {
      status = missingStatus
      body = { error: { message: 'Message unavailable' } }
    } else if (request.pathname.endsWith('/messages/new')) {
      body = { id: 'new', threadId: 'new-thread', internalDate: String(NOW + 1),
        labelIds: ['INBOX'], payload: { headers: [{ name: 'Subject', value: 'A new request' }] } }
    } else throw new Error(`Unexpected provider path ${request.pathname}`)
    return { status, ok: status >= 200 && status < 300,
      json: async () => body, text: async () => JSON.stringify(body) }
  }
  return createGoogleConnector({ fetch, clientId: 'fixture-client', clientSecret: 'fixture-secret',
    pubsubTopic: '', now: () => NOW })
}

test('a deleted history message cannot block later arrivals or consume a history page token', async () => {
  const google = connector()
  const first = await google.runIncrementalSync(connection, history)
  assert.deepEqual(first.events.map(event => [event.messageId, event.isDeleted]), [['gone', true], ['new', false]])
  assert.equal(first.events.filter(event => event.messageId === 'gone').length, 1)
  assert.equal(first.hasMore, true)
  assert.deepEqual(JSON.parse(first.checkpoint.cursor!), { historyId: '100', pageToken: 'history-second' })
  const final = await google.runIncrementalSync(connection, first.checkpoint)
  assert.deepEqual(final.events, [])
  assert.equal(final.hasMore, false)
  assert.deepEqual(JSON.parse(final.checkpoint.cursor!), { historyId: '300' })
})

test('a deleted historical list entry is skipped while list pagination advances', async () => {
  const google = connector()
  const first = await google.runInitialSync(connection)
  assert.deepEqual(first.events.map(event => event.messageId), ['new'])
  assert.equal(first.hasMore, true)
  assert.deepEqual(JSON.parse(first.checkpoint.cursor!), { historyId: '100', pageToken: 'list-second' })
  const final = await google.runInitialSync(connection, first.checkpoint)
  assert.deepEqual(final.events, [])
  assert.equal(final.hasMore, false)
  assert.deepEqual(JSON.parse(final.checkpoint.cursor!), { historyId: '100' })
})

test('a deleted recovery entry preserves the cutoff and resumes history after the final list page', async () => {
  const google = connector()
  const first = await google.runIncrementalSync(connection, recovery)
  assert.deepEqual(first.events.map(event => event.messageId), ['new'])
  assert.deepEqual(JSON.parse(first.checkpoint.cursor!), { ...JSON.parse(recovery.cursor), pageToken: 'list-second' })
  const final = await google.runIncrementalSync(connection, first.checkpoint)
  assert.equal(final.hasMore, true)
  assert.deepEqual(JSON.parse(final.checkpoint.cursor!), { historyId: '100' })
})

for (const status of [403, 429, 503]) {
  for (const [phase, checkpoint] of [['history', history], ['recovery', recovery], ['initial', undefined]] as const) {
    test(`${phase} still fails on message-read ${status} without consuming the saved checkpoint`, async () => {
      const google = connector(status)
      const before = JSON.stringify(checkpoint)
      const run = phase === 'initial' ? google.runInitialSync(connection)
        : google.runIncrementalSync(connection, checkpoint as SyncCheckpoint)
      await assert.rejects(run, error => error instanceof GmailApiError && error.status === status)
      assert.equal(JSON.stringify(checkpoint), before)
    })
  }
}
