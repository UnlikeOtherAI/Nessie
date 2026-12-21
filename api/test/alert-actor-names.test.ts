import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { listUserAlerts } from '../src/services/alerts.js'

const read = (
  fields: Record<string, unknown>, personNames?: (ids: readonly string[]) => Promise<Map<string, string>>,
) => {
  const row = {
    id: 'alert', kind: 'mention', messageId: 'card', channelId: 'room', threadId: 'thread',
    actorUserId: null, actorAgentId: null, readAt: null, createdAt: new Date(),
    isAnnouncement: false, ...fields,
  }
  const prisma = {
    guestSetup: { count: async () => 0 },
    teamSectionRule: { findMany: async () => [] },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    userAlert: {
      groupBy: async () => [{ kind: row.kind }],
      count: async () => 1,
      findMany: async ({ include, select }: { include?: Record<string, unknown>; select?: unknown }) => {
        // The page's window of the reader's own rows, then the visible rows of that window.
        if (select) return [{ id: row.id, createdAt: row.createdAt }]
        assert.deepEqual(include?.message, { select: {
          id: true, rootMessageId: true, agentId: true, agent: { select: { name: true } },
        } })
        return [row]
      },
    },
  } as unknown as PrismaClient
  return listUserAlerts(prisma, { organizationId: 'org', teamId: 'team', userId: 'reader', personNames })
}

test('old card alerts recover their agent from the linked message', async () => {
  const result = await read({ message: {
    id: 'card', rootMessageId: null, agentId: 'morning-joke', agent: { name: 'Morning Joke' },
  } })
  assert.equal(result.data[0]?.actorAgentId, 'morning-joke')
  assert.equal(result.data[0]?.actorDisplayName, 'Morning Joke')
})

test('an explicit actor keeps precedence over the message author', async () => {
  const result = await read({ actorAgentId: 'explicit', actorAgent: { name: 'Explicit actor' },
    message: { id: 'card', agentId: 'other', agent: { name: 'Other' } },
  })
  assert.equal(result.data[0]?.actorDisplayName, 'Explicit actor')
  assert.equal(result.data[0]?.actorAgentId, 'explicit')
})

test('SSO alert names come from the live directory, never the stored profile', async () => {
  const fields = { actorUserId: 'person', actorUser: { displayName: 'Stale', uoaSub: 'subject' } }
  const result = await read(fields, async (ids) => {
    assert.deepEqual(ids, ['person'])
    return new Map([['person', 'Current name']])
  })
  assert.equal(result.data[0]?.actorDisplayName, 'Current name')
  assert.equal((await read(fields)).data[0]?.actorDisplayName, null)
  assert.equal((await read(fields, async () => new Map())).data[0]?.actorDisplayName, null)
})
