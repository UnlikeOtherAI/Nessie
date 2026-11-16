import assert from 'node:assert/strict'
import test from 'node:test'

import { WsEventSchema } from '@nessie/schemas'

import { buildMessageEnvelope, publishMessageEnvelope } from '../src/message-envelope.js'

const CHANNEL_ID = '11111111-1111-4111-8111-111111111111'
const THREAD_ID = '22222222-2222-4222-8222-222222222222'
const MESSAGE_ID = '33333333-3333-4333-8333-333333333333'
const ROOT_ID = '44444444-4444-4444-8444-444444444444'
const ADA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const BEN = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

const announcement = (overrides: Partial<Parameters<typeof buildMessageEnvelope>[0]> = {}) => ({
  channelId: CHANNEL_ID,
  message: { content: 'Hello there', id: MESSAGE_ID, role: 'user' },
  threadId: THREAD_ID,
  ...overrides,
})

const asFrame = (event: string, data: unknown) =>
  WsEventSchema.parse({ data, event, ts: '2026-11-16T20:00:00.000Z', type: 'event' })

test('a message that mentions people carries them, sorted and once each', () => {
  const envelope = buildMessageEnvelope(announcement({ mentionUserIds: [BEN, ADA, BEN] }))
  assert.deepEqual(envelope.mentionUserIds, [ADA, BEN])
  // The field survives the publisher's own parse rather than being stripped.
  const frame = asFrame('message.new', envelope)
  assert.deepEqual((frame.data as unknown as { mentionUserIds?: string[] }).mentionUserIds, [ADA, BEN])
})

test('a message that mentions nobody carries no field at all', () => {
  for (const mentionUserIds of [undefined, []]) {
    const envelope = buildMessageEnvelope(announcement(mentionUserIds ? { mentionUserIds } : {}))
    assert.equal('mentionUserIds' in envelope, false)
    assert.equal('mentionUserIds' in (asFrame('message.new', envelope).data as unknown as object), false)
  }
})

test('a restricted reply still carries who it alerts, and no content', async () => {
  const published: { data: unknown; event: string }[] = []
  await publishMessageEnvelope(
    { publishWs: async (_scopes, input) => { published.push(input) } },
    [{ kind: 'channel', channelId: CHANNEL_ID as never }],
    announcement({
      message: { content: 'secret', id: MESSAGE_ID, restricted: true, role: 'assistant' },
      mentionUserIds: [ADA],
      rootMessageId: ROOT_ID,
    }),
  )
  assert.equal(published.length, 1)
  const [only] = published
  assert.equal(only?.event, 'message.reply')
  const data = asFrame('message.reply', only?.data).data as unknown as Record<string, unknown>
  assert.deepEqual(data.mentionUserIds, [ADA])
  assert.equal(data.restricted, true)
  assert.equal('contentPreview' in data, false)
})

test('a frame from an older publisher, without the field, still parses', () => {
  const frame = asFrame('message.new', {
    channelId: CHANNEL_ID, contentPreview: 'Hi', messageId: MESSAGE_ID, role: 'user', threadId: THREAD_ID,
  })
  assert.equal('mentionUserIds' in (frame.data as unknown as object), false)
})

test('an announcement says so on its frame, and an ordinary message carries no mark', () => {
  const marked = buildMessageEnvelope(announcement({
    message: { content: 'All hands at ten', id: MESSAGE_ID, isAnnouncement: true, role: 'user' },
  }))
  assert.equal(marked.isAnnouncement, true)
  const frame = asFrame('message.new', marked)
  assert.equal((frame.data as unknown as { isAnnouncement?: boolean }).isAnnouncement, true)
  assert.equal('isAnnouncement' in buildMessageEnvelope(announcement()), false)
  assert.equal('isAnnouncement' in buildMessageEnvelope(announcement({
    message: { content: 'Hello there', id: MESSAGE_ID, isAnnouncement: false, role: 'user' },
  })), false)
})
