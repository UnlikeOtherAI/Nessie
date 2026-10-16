import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { WsScope } from '@nessie/schemas'

import {
  listRealtimeEventsAfterCursor,
  parseLastRealtimeEventId,
  type RealtimeReplayEvent,
} from '@nessie/runtime'

import { resolveUserChannelRealtimeScopes } from '../src/services/realtime-events.js'

const organizationId = '00000000-0000-4000-8000-000000000001'
const otherOrganizationId = '00000000-0000-4000-8000-000000000002'
const userId = '00000000-0000-4000-8000-000000000003'
const channelA = '00000000-0000-4000-8000-00000000000a'
const channelB = '00000000-0000-4000-8000-00000000000b'
const channelC = '00000000-0000-4000-8000-00000000000c'

type ReplayTestRow = RealtimeReplayEvent & { payloadOrganizationId: string }

test('realtime replay query returns only accessible channel events after the cursor', async () => {
  const rows: ReplayTestRow[] = [
    makeEvent(5n, channelA, organizationId),
    makeEvent(1n, channelA, organizationId),
    makeEvent(4n, channelC, organizationId),
    makeEvent(3n, channelA, otherOrganizationId),
    makeEvent(2n, channelB, organizationId),
  ]
  let capturedSql: string | null = null
  let capturedParams: unknown[] | null = null
  const pool = {
    query: async (sql: string, params: unknown[]) => {
      capturedSql = sql
      capturedParams = params
      const [rowOrganizationId, afterEventId, channelIds, recipientUserId] = params as [
        string,
        bigint,
        string[],
        string,
      ]
      const visible = (row: ReplayTestRow) => row.payloadOrganizationId === rowOrganizationId
        && ((row.channelId !== null && channelIds.includes(row.channelId)) || row.recipientUserId === recipientUserId)
      const cursorValid = afterEventId === 0n || rows.some((row) => row.id === afterEventId && visible(row))
      return {
        rows: rows
          .filter((row) => row.id > afterEventId)
          .filter(visible)
          .sort((left, right) => (left.id < right.id ? -1 : 1))
          .map((row) => ({
            cursor_valid: cursorValid,
            id: row.id.toString(),
            organization_id: row.payloadOrganizationId,
            channel_id: row.channelId,
            recipient_user_id: row.recipientUserId,
            event_type: row.eventType,
            payload: row.payload,
            created_at: row.createdAt,
          })),
      }
    },
  }

  const result = await listRealtimeEventsAfterCursor(pool as never, {
    afterEventId: 2n,
    channelIds: [channelA, channelB],
    organizationId,
    userId,
  })

  assert.deepEqual(result.events.map((row) => row.id), [5n])
  assert.equal(result.truncated, false, 'a page well under the cap reports no gap')
  assert.match(capturedSql ?? '', /FROM realtime_events/)
  assert.match(capturedSql ?? '', /organization_id = \$1/)
  assert.match(capturedSql ?? '', /id > CASE WHEN cursor_state\.valid THEN \$2 ELSE 0 END/)
  assert.match(capturedSql ?? '', /EXISTS \([\s\S]*WHERE id = \$2 AND organization_id = \$1/)
  assert.match(capturedSql ?? '', /channel_id = ANY\(\$3::uuid\[\]\)/)
  assert.match(capturedSql ?? '', /recipient_user_id = \$4/)
  assert.match(capturedSql ?? '', /LIMIT \$5/)
  // 5001, not 5000: the row past the cap is asked for so a page that ended *on*
  // the cap can be told from one the cap cut short. It is counted, never
  // delivered — see `listRealtimeEventsAfterCursor`.
  assert.deepEqual(capturedParams, [organizationId, 2n, [channelA, channelB], userId, 5001, 86400])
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
        ? [{ kind: 'channel', channelId }]
        : [
            { kind: 'organization', organizationId: orgId },
            { kind: 'channel', channelId },
          ],
    organizationId,
    teamId: '00000000-0000-4000-8000-000000000004',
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
): ReplayTestRow => ({
  id,
  channelId,
  eventType: 'message.new',
  payload: { type: 'event', event: 'message.new', data: {}, ts: new Date().toISOString() },
  payloadOrganizationId,
  createdAt: new Date(),
  recipientUserId: null,
})
