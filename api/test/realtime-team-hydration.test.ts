import assert from 'node:assert/strict'
import test from 'node:test'
import { createSseSessionLifetime } from '../src/realtime/sse-session-lifetime.js'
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
    const hydration = createConnectionHydration({
      sessions: createSseSessionLifetime(new Set(), connections), canReadThread: async () => true,
      canReadUserReplay: async () => true, resetConnectionGates: () => undefined,
      canReadTeam: async () => allowed,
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
