import assert from 'node:assert/strict'
import test from 'node:test'
import { createConnectionHydration } from '../src/realtime/connection-hydration.js'
import type { UserSseConnection } from '../src/realtime/notification-delivery.js'

for (const allowed of [true, false]) {
  test(`team replay ${allowed ? 'reaches current members' : 'refuses revoked members'}`, async () => {
    const written: string[] = []
    let ended = false
    let requestedTeam: string | undefined
    const connection = { kind: 'user', organizationId: 'org', teamId: 'team', userId: 'user',
      channelIds: new Set<string>(), scopes: [], pending: [], hydrating: true, lastEventId: 0n,
      response: { write: (value: string) => { written.push(value); return true },
        end: () => { ended = true } },
    } as unknown as UserSseConnection
    const connections = new Set([connection])
    const hydration = createConnectionHydration({ canReadTeam: async () => allowed,
      userSseConnections: connections, threadSseConnections: new Set(), transport: {
        listThreadEvents: async () => [],
        listRealtimeEventsAfter: async (input) => {
          requestedTeam = input.teamId
          return { truncated: false, events: [{ id: 1n, channelId: null, recipientUserId: null,
            teamId: 'team', createdAt: new Date(), eventType: 'directory.updated',
            payload: { type: 'event', event: 'directory.updated', data: { kind: 'person', id: 'subject' }, ts: new Date().toISOString() } }] }
        },
      },
    })
    await hydration.hydrateUserConnection(connection)
    assert.equal(requestedTeam, 'team')
    assert.equal(written.length, allowed ? 1 : 0)
    assert.equal(ended, !allowed)
    assert.equal(connections.has(connection), allowed)
  })
}


test('a fresh page reads the head once, never the retained backlog; reconnect replays missed events', async () => {
  const written: string[] = []
  let headReads = 0
  let replayReads = 0
  const connection = { kind: 'user', organizationId: 'org', teamId: 'team', userId: 'user',
    channelIds: new Set<string>(), scopes: [], pending: [], hydrating: true, lastEventId: 0n,
    response: { write: (value: string) => { written.push(value); return true } },
  } as unknown as UserSseConnection
  const hydration = createConnectionHydration({
    userSseConnections: new Set([connection]), threadSseConnections: new Set(), transport: {
      listThreadEvents: async () => [],
      readRealtimeHead: async organizationId => { assert.equal(organizationId, 'org'); headReads += 1; return 291n },
      listRealtimeEventsAfter: async (input) => {
        replayReads += 1
        assert.equal(input.afterEventId, 291n)
        return { truncated: true, events: [] }
      },
    },
  })
  await hydration.hydrateUserConnection(connection, true)
  assert.equal(headReads, 1)
  assert.equal(replayReads, 0, 'opening a fresh page does not read retained events')
  assert.equal(connection.lastEventId, 291n)
  assert.equal(connection.hydrating, false)
  assert.match(written[0] ?? '', /id: 291/)
  connection.hydrating = true
  await hydration.hydrateUserConnection(connection)
  assert.equal(headReads, 1, 'reconnect must not jump over missed events')
  assert.equal(replayReads, 1)
  assert.match(written[1] ?? '', /realtime.gap/)
})


for (const allowed of [true, false]) {
  test(`head acknowledgement ${allowed ? 'drains a concurrent live event' : 'honors team revocation'}`, async () => {
    const written: string[] = []
    let ended = false
    const connection = { kind: 'user', organizationId: 'org', teamId: 'team', userId: 'user',
      channelIds: new Set<string>(), scopes: [], pending: [], hydrating: true, lastEventId: 0n,
      response: { write: (value: string) => { written.push(value); return true }, end: () => { ended = true } },
    } as unknown as UserSseConnection
    const connections = new Set([connection])
    const hydration = createConnectionHydration({ canReadTeam: async () => allowed,
      userSseConnections: connections, threadSseConnections: new Set(), transport: {
        listThreadEvents: async () => [],
        listRealtimeEventsAfter: async () => { throw new Error('Fresh connections must not replay') },
        readRealtimeHead: async () => {
          connection.pending.push({ id: 292n, channelId: null, recipientUserId: null,
            teamId: 'team', createdAt: new Date(), eventType: 'directory.updated',
            payload: { type: 'event', event: 'directory.updated', data: { kind: 'person', id: 'subject' },
              ts: new Date().toISOString() } })
          return 291n
        },
      },
    })
    await hydration.hydrateUserConnection(connection, true)
    assert.equal(ended, !allowed)
    assert.equal(connections.has(connection), allowed)
    assert.equal(written.length, allowed ? 2 : 0)
    assert.equal(connection.hydrating, false)
    if (allowed) {
      assert.match(written[0] ?? '', /id: 291/)
      assert.match(written[1] ?? '', /id: 292/)
      assert.equal(connection.lastEventId, 292n)
    }
  })
}
