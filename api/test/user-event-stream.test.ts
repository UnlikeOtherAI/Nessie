import assert from 'node:assert/strict'
import test from 'node:test'

import { createTeamScopeAdmitter, withAdmittedTeamScope } from '@nessie/db'
import type { PrismaClient } from '@prisma/client'
import { parseChannelId, parseOrganizationId, parseUserId, type WsScope } from '@nessie/schemas'

import {
  listRealtimeEventsAfterCursor,
  parseLastRealtimeEventId,
  type RealtimeReplayEvent,
} from '@nessie/runtime'

import { resolveUserChannelRealtimeScopes } from '../src/services/realtime-events.js'

const organizationId = parseOrganizationId('00000000-0000-4000-8000-000000000001')
const otherOrganizationId = parseOrganizationId('00000000-0000-4000-8000-000000000002')
const userId = parseUserId('00000000-0000-4000-8000-000000000003')
const teamId = '00000000-0000-4000-8000-000000000004'
const siblingTeamId = '00000000-0000-4000-8000-000000000005'
const channelA = parseChannelId('00000000-0000-4000-8000-00000000000a')
const channelB = parseChannelId('00000000-0000-4000-8000-00000000000b')
const channelC = parseChannelId('00000000-0000-4000-8000-00000000000c')

type ReplayTestRow = RealtimeReplayEvent

const admitSubscriber = async () => {
  const originalSession = Object.freeze({ subscriber: userId, session: 'realtime-unit-session' })
  return createTeamScopeAdmitter({ verify: async (proof) => {
    assert.equal(proof, originalSession)
    return { organizationId, teamId, principalId: userId, principalKind: 'user',
      authorityKind: 'human_session', authorityRef: '00000000-0000-4000-8000-000000000006',
      authorityFence: '1', subjectVersion: '0', externalOrganizationId: null, externalTeamId: null,
      expiresAt: Date.now() + 30_000 }
  } }).admit(originalSession)
}

test('realtime replay query returns only accessible channel events after the cursor', async () => {
  const rows: ReplayTestRow[] = [
    makeEvent(5n, channelA, organizationId),
    makeEvent(1n, channelA, organizationId),
    makeEvent(4n, channelC, organizationId),
    makeEvent(3n, channelA, otherOrganizationId),
    makeEvent(2n, channelB, organizationId),
    makeEvent(6n, channelA, organizationId, siblingTeamId),
  ]
  let capturedSql: string | null = null
  let capturedParams: unknown[] | null = null
  const pool = {
    query: async (sql: string, params: unknown[]) => {
      capturedSql = sql
      capturedParams = params
      const [rowOrganizationId, rowTeamId, afterEventId, channelIds, recipientUserId] = params as [
        string,
        string,
        bigint,
        string[],
        string,
      ]
      return {
        rows: rows
          .filter((row) => row.id > afterEventId)
          .filter((row) =>
            (row.channelId !== null && channelIds.includes(row.channelId))
            || row.recipientUserId === recipientUserId,
          )
          .filter((row) => row.organizationId === rowOrganizationId && row.teamId === rowTeamId)
          .sort((left, right) => (left.id < right.id ? -1 : 1))
          .map((row) => ({
            id: row.id,
            organization_id: row.organizationId,
            team_id: row.teamId,
            channel_id: row.channelId,
            recipient_user_id: row.recipientUserId,
            event_type: row.eventType,
            payload: { message: row.payload, scopes: row.scopes },
            created_at: row.createdAt,
            delivery_kind: 'durable_ws',
            replayable: true,
            expires_at: null,
          })),
      }
    },
  }

  const result = await withAdmittedTeamScope(await admitSubscriber(), () =>
    listRealtimeEventsAfterCursor(pool as never, {
      afterEventId: 2n,
      channelIds: [channelA, channelB],
      organizationId,
      userId,
    }))

  assert.deepEqual(result.events.map((row) => row.id), [5n])
  assert.equal(result.truncated, false, 'a page well under the cap reports no gap')
  assert.match(capturedSql ?? '', /FROM realtime_events/)
  assert.match(capturedSql ?? '', /organization_id\s*=\s*\$1/)
  assert.match(capturedSql ?? '', /team_id\s*=\s*\$2/)
  assert.match(capturedSql ?? '', /id\s*>\s*\$3/)
  assert.match(capturedSql ?? '', /channel_id\s*=\s*ANY\(\$4::uuid\[\]\)/)
  assert.match(capturedSql ?? '', /recipient_user_id\s*=\s*\$5/)
  assert.match(capturedSql ?? '', /LIMIT \$6/)
  // 5001, not 5000: the row past the cap is asked for so a page that ended *on*
  // the cap can be told from one the cap cut short. It is counted, never
  // delivered — see `listRealtimeEventsAfterCursor`.
  assert.deepEqual(capturedParams, [organizationId, teamId, 2n, [channelA, channelB], userId, 5001])
})

test('realtime replay refuses a missing session or a different subscriber before querying', async () => {
  const pool = { query: async () => assert.fail('An unauthorized replay must not query stored events.') }
  const input = { afterEventId: 0n, channelIds: [channelA], organizationId, userId }
  await assert.rejects(listRealtimeEventsAfterCursor(pool as never, input), /admitted team scope/)
  await withAdmittedTeamScope(await admitSubscriber(), async () => {
    await assert.rejects(listRealtimeEventsAfterCursor(pool as never,
      { ...input, userId: siblingTeamId }), /subscriber only/)
    await assert.rejects(listRealtimeEventsAfterCursor(pool as never,
      { ...input, organizationId: otherOrganizationId }), /subscriber only/)
  })
})

test('realtime membership resolution returns the union of channel scopes', async () => {
  const prisma = {
    channelMember: {
      findMany: async () => [
        {
          channel: {
            id: channelA,
            organizationId,
            systemChannelType: null,
          },
        },
        {
          channel: {
            id: channelB,
            organizationId,
            systemChannelType: 'personal_assistant',
          },
        },
      ],
    },
    messageThreadFollow: {
      findMany: async () => [],
    },
  } as unknown as PrismaClient

  const scopes = await resolveUserChannelRealtimeScopes(prisma, {
    buildChannelRealtimeScopes: ({ channelId, organizationId: orgId, systemChannelType }) =>
      systemChannelType === 'personal_assistant'
        ? [{ kind: 'channel', channelId: parseChannelId(channelId) }]
        : [
            { kind: 'organization', organizationId: parseOrganizationId(orgId) },
            { kind: 'channel', channelId: parseChannelId(channelId) },
          ],
    organizationId,
    userId,
  })

  assert.deepEqual(scopes, [
    { kind: 'user', organizationId, userId },
    { kind: 'channel', channelId: channelA },
    { kind: 'channel', channelId: channelB },
  ] satisfies WsScope[])
})

test('last realtime event id parser ignores invalid cursors', () => {
  assert.equal(parseLastRealtimeEventId('42'), 42n)
  assert.equal(parseLastRealtimeEventId(undefined), 0n)
  assert.equal(parseLastRealtimeEventId('not-a-number'), 0n)
})

const makeEvent = (
  id: bigint,
  channelId: string,
  payloadOrganizationId: string,
  eventTeamId = teamId,
): ReplayTestRow => ({
  id,
  channelId,
  eventType: 'message.new',
  payload: { type: 'event', event: 'message.new', data: {
    messageId: String(id), role: 'user', channelId, threadId: '00000000-0000-4000-8000-000000000007',
  }, ts: new Date().toISOString() },
  organizationId: payloadOrganizationId,
  teamId: eventTeamId,
  scopes: [{ kind: 'channel', channelId: parseChannelId(channelId) }],
  createdAt: new Date(),
  recipientUserId: null,
})
