import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PushDispatchJobPayloadSchema } from '../jobs.js'

const addressed = (overrides: Record<string, unknown> = {}) => ({
  authorName: 'DeepWater',
  channelId: randomUUID(),
  contentSnippet: 'Your DeepWater research has finished.',
  mentionUserIds: [],
  messageId: randomUUID(),
  organizationId: randomUUID(),
  recipientUserIds: [randomUUID()],
  threadId: randomUUID(),
  ...overrides,
})

test('a generic notification may carry its own wording in place of its content', () => {
  const parsed = PushDispatchJobPayloadSchema.parse(addressed({
    contentVisibility: 'generic',
    genericBody: '  Your DeepWater research has finished.  ',
  }))
  assert.equal(parsed.genericBody, 'Your DeepWater research has finished.')
})

test('only a generic notification replaces its content', () => {
  assert.equal(PushDispatchJobPayloadSchema.safeParse(addressed({ genericBody: 'News.' })).success, false)
  assert.equal(
    PushDispatchJobPayloadSchema.safeParse(addressed({ contentVisibility: 'full', genericBody: 'News.' })).success,
    false,
  )
  assert.equal(
    PushDispatchJobPayloadSchema.safeParse(addressed({ contentVisibility: 'generic', genericBody: ' ' })).success,
    false,
    'an empty wording would show nothing',
  )
})

test('an interactive reply is addressed to its requester and never a channel\u2019s members', () => {
  assert.equal(PushDispatchJobPayloadSchema.safeParse(addressed({ interactiveReply: true })).success, true)
  assert.equal(
    PushDispatchJobPayloadSchema.safeParse(addressed({
      authorUserId: randomUUID(),
      interactiveReply: true,
      recipientUserIds: undefined,
    })).success,
    false,
    'a flagged job with no explicit recipient would fan out to a channel’s members',
  )
  assert.equal(
    PushDispatchJobPayloadSchema.safeParse(addressed({ interactiveReply: false })).success,
    false,
    'the flag only ever says yes; absence is the ordinary meaning',
  )
})
