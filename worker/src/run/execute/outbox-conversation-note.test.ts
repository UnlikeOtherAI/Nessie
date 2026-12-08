import assert from 'node:assert/strict'
import test from 'node:test'

import { createConsumedSourceSink } from './disclosure-basis.js'
import { loadOutboxSendBackCounts, outboxConversationNote, readOutboxSendBack } from './outbox-conversation-note.js'
import { admitConversationTurns, renderSteeringTurns, type ConversationAdmission, type ConversationTurnRow } from './prompt-conversation.js'

const ORG = '11111111-1111-4111-8111-111111111111'
const REQUEST = '22222222-2222-4222-8222-222222222222'
const ITEM_1 = '33333333-3333-4333-8333-333333333331'
const ITEM_2 = '33333333-3333-4333-8333-333333333332'
const USER = '44444444-4444-4444-8444-444444444444'
const CHANNEL = '55555555-5555-4555-8555-555555555555'
const THREAD = '66666666-6666-4666-8666-666666666666'

test('outboxConversationNote formats request card and send-back batch instructions with live counts', () => {
  const cardNote = outboxConversationNote({ outboxRequestRef: { schemaVersion: 1, requestId: REQUEST } })
  assert.ok(cardNote)
  assert.match(cardNote, new RegExp(`requestId=${REQUEST}`))
  assert.match(cardNote, /clients_outbox_read/)
  assert.match(cardNote, /expectedRevision/)

  const sendBackMeta = { outboxSendBack: { schemaVersion: 1, requestId: REQUEST, itemIds: [ITEM_1] } }
  assert.deepEqual(readOutboxSendBack(sendBackMeta), { schemaVersion: 1, requestId: REQUEST, itemIds: [ITEM_1] })
  const counts = new Map([[REQUEST, { toReview: 4, withAgent: 1, scheduled: 2 }]])
  const note = outboxConversationNote(sendBackMeta, counts)
  assert.ok(note)
  assert.match(note, new RegExp(`requestId=${REQUEST}`))
  assert.match(note, new RegExp(ITEM_1))
  assert.match(note, /1 with_agent, 4 waiting in to_review, 2 scheduled/)
  assert.match(note, /procedural or structural rule/)
  assert.match(note, /memory_save kind="procedure"/)
  assert.match(note, /check all the other/)
  assert.match(note, /expectedRevision/)
})

test('loadOutboxSendBackCounts aggregates batch counts and tolerates partial Prisma fakes', async () => {
  assert.equal((await loadOutboxSendBackCounts({}, ORG, [
    { metadata: { outboxSendBack: { schemaVersion: 1, requestId: REQUEST, itemIds: [ITEM_1] } } },
  ])).size, 0)

  let queried: unknown
  const counts = await loadOutboxSendBackCounts({
    outboxItem: {
      groupBy: async (args: unknown) => {
        queried = args
        return [
          { requestId: REQUEST, status: 'to_review', _count: { _all: 5 } },
          { requestId: REQUEST, status: 'with_agent', _count: { _all: 1 } },
          { requestId: REQUEST, status: 'scheduled', _count: { _all: 1 } },
        ]
      },
    },
  }, ORG, [
    { metadata: { outboxSendBack: { schemaVersion: 1, requestId: REQUEST, itemIds: [ITEM_1] } } },
    { metadata: { outboxSendBack: { schemaVersion: 1, requestId: REQUEST, itemIds: [ITEM_2] } } },
  ])
  assert.deepEqual((queried as { where: { organizationId: string; requestId: { in: string[] } } }).where,
    { organizationId: ORG, requestId: { in: [REQUEST] } })
  assert.deepEqual(counts.get(REQUEST), { toReview: 5, withAgent: 1, scheduled: 1 })
})

test('admitConversationTurns and renderSteeringTurns carry Outbox batch notes onto turns', async () => {
  const sendBackMeta = { outboxSendBack: { schemaVersion: 1, requestId: REQUEST, itemIds: [ITEM_1] } }
  const prisma = {
    attachment: { findMany: async () => [] },
    agentCard: { findMany: async () => [] },
    outboxItem: {
      groupBy: async () => [
        { requestId: REQUEST, status: 'with_agent', _count: { _all: 1 } },
        { requestId: REQUEST, status: 'to_review', _count: { _all: 3 } },
      ],
    },
  } as never
  const admission: ConversationAdmission = {
    organizationId: ORG,
    viewer: { kind: 'user', userId: USER, scopes: [{ scopeType: 'channel', scopeId: CHANNEL }] },
    consumedSources: createConsumedSourceSink(),
  }
  const rows: ConversationTurnRow[] = [
    {
      id: '77777777-7777-4777-8777-777777777771',
      content: 'Prepared messages for “Pubs” wait in Clients › Outbox.',
      createdAt: new Date('2026-12-08T07:00:00Z'),
      role: 'assistant',
      rootMessageId: null,
      threadId: THREAD,
      agentId: '88888888-8888-4888-8888-888888888888',
      metadata: { outboxRequestRef: { schemaVersion: 1, requestId: REQUEST } },
      onBehalfOfUserId: null,
      userId: null,
      agent: { name: 'Sales Director' },
      basisScopes: [],
      disclosureSources: [],
      thread: { channel: { id: CHANNEL, systemChannelType: null, type: 'standard', visibility: 'public' } },
    },
    {
      id: '77777777-7777-4777-8777-777777777772',
      content: 'Sent back from the Outbox: one message for “Pubs”.\n\nCheck all the other.',
      createdAt: new Date('2026-12-08T07:01:00Z'),
      role: 'user',
      rootMessageId: '77777777-7777-4777-8777-777777777771',
      threadId: THREAD,
      agentId: null,
      metadata: sendBackMeta,
      onBehalfOfUserId: null,
      userId: USER,
      agent: null,
      basisScopes: [],
      disclosureSources: [],
      thread: { channel: { id: CHANNEL, systemChannelType: null, type: 'standard', visibility: 'public' } },
    },
  ]
  const admitted = await admitConversationTurns(prisma, admission, rows)
  assert.match(admitted[0]!.cardNote ?? '', new RegExp(`Outbox batch requestId=${REQUEST}`))
  assert.match(admitted[1]!.cardNote ?? '', /1 with_agent, 3 waiting in to_review/)

  const steered = await renderSteeringTurns(prisma, {
    files: {} as never,
    messages: [{ id: rows[1]!.id, content: rows[1]!.content, metadata: sendBackMeta }],
    organizationId: ORG,
  })
  const rendered = steered.get(rows[1]!.id)!
  assert.match(typeof rendered.content === 'string' ? rendered.content : '', /1 with_agent, 3 waiting in to_review/)
})
