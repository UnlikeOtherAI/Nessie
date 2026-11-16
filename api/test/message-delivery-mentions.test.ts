import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, WsEventSchema } from '@nessie/schemas'

import type { CreateThreadMessageResult } from '../src/services/message-create.js'
import { deliverCreatedMessage, type DeliveredMessageThread } from '../src/services/message-delivery.js'

// T8 (docs/plans/2026-11-16-unread-alerts-followups.md): a person's send
// announces whom it alerts as mentioned — the list `createThreadMessage`
// handed to the alerts and the push — so the open app's banner can follow the
// Mentions switch. A send that mentions nobody carries no field.
const ORG = randomUUID()
const TEAM = randomUUID()
const CHANNEL = randomUUID()
const THREAD = randomUUID()
const AUTHOR = randomUUID()
const ADA = randomUUID()

type Created = Extract<CreateThreadMessageResult, { kind: 'created' }>

const created = (mentioned: string[]): Created => ({
  kind: 'created',
  alertedUserIds: mentioned,
  channelAgents: [],
  linkedAttachmentCount: 0,
  ...(mentioned.length > 0 ? { mentionUserIds: mentioned } : {}),
  pendingAgentInvites: [],
  message: {
    agentId: null,
    content: 'Hello @Ada',
    createdAt: new Date('2026-11-16T20:00:00.000Z'),
    embeddingSource: 'omitted_private_source',
    id: randomUUID(),
    isAnnouncement: false,
    role: 'user',
    userId: AUTHOR,
  } as unknown as Created['message'],
})

const thread: DeliveredMessageThread = {
  id: THREAD,
  channel: { id: CHANNEL, systemChannelType: null, type: 'standard', visibility: 'public' },
}

const deliver = async (result: Created) => {
  const published: { data: unknown; event: string }[] = []
  await deliverCreatedMessage({
    buildChannelRealtimeScopes: () => [],
    messageMemoryCaptureConfig: null,
    prisma: {} as PrismaClient,
    realtimeHub: { publishWs: async (_scopes, input) => { published.push(input) } },
  }, {
    actorContext: AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: AUTHOR },
      tenant: { organizationId: ORG, teamId: TEAM },
      actionContext: { requestId: randomUUID() },
    }),
    log: { error: (details, message) => { throw new Error(`${message}: ${String(details['err'])}`) } },
    result,
    thread,
  })
  return published
}

test('a send that mentions someone names them on the frame and alerts exactly them', async () => {
  const published = await deliver(created([ADA]))
  const frame = published.find((entry) => entry.event === 'message.new')
  const parsed = WsEventSchema.parse({ ...frame, ts: '2026-11-16T20:00:00.000Z', type: 'event' })
  const alerted = published
    .filter((entry) => entry.event === 'alert.created')
    .map((entry) => (entry.data as { userId: string }).userId)
  assert.deepEqual((parsed.data as unknown as { mentionUserIds?: string[] }).mentionUserIds, [ADA])
  assert.deepEqual(alerted, [ADA])
})

test('a send that mentions nobody carries no mention field', async () => {
  const published = await deliver(created([]))
  const frame = published.find((entry) => entry.event === 'message.new')
  assert.ok(frame)
  assert.equal('mentionUserIds' in (frame.data as object), false)
})
