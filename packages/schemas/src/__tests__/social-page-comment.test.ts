import assert from 'node:assert/strict'
import test from 'node:test'

import {
  EFFECTFUL_TOOL_CATEGORY_IDS,
  INTERNAL_EVENTS,
  internalEventByPurpose,
  internalEventConfigArm,
  internalEventRuleViolations,
  SOCIAL_COMMENT_REPLY_PURPOSE,
  SOCIAL_PAGE_COMMENT_EVENT as COMMENTS,
  SocialPageCommentPayloadSchema,
  SocialPageCommentSummarySchema,
  TOOL_CATEGORY_IDS,
} from '../index.js'

// The public comment event (docs/plans/2026-09-28-comms/event-triggers.md §8,
// C§1.2): shipped, following every catalogue rule, scoped to one Clients
// channel with a thread per post, untrusted, confined to the social tools and
// knowledge reads without document_read, limited to 12 wakes an hour and 40 a
// day per post, suggest by default.

const ENDPOINT = '70000000-0000-4000-8000-000000000001'

test('the comment event is shipped and follows the catalogue\'s rules', () => {
  assert.ok((INTERNAL_EVENTS as readonly { name: string }[]).some((entry) => entry.name === 'social.page_comment'))
  assert.deepEqual(internalEventRuleViolations(COMMENTS), [])
  assert.equal(internalEventByPurpose(SOCIAL_COMMENT_REPLY_PURPOSE), COMMENTS)
  assert.deepEqual(COMMENTS.scope, { kind: 'comms_endpoint', configKey: 'endpointId' })
  assert.deepEqual(
    [COMMENTS.threads, COMMENTS.subjectNoun, COMMENTS.trust, COMMENTS.targetChannel, COMMENTS.oneLivePerScope],
    ['per_subject', 'post', 'untrusted', 'event_owned', true],
  )
  assert.deepEqual(COMMENTS.toolCategories, { social: 'all', knowledge: 'safe_only' })
  assert.deepEqual(COMMENTS.excludedTools, ['document_read'])
  assert.deepEqual(COMMENTS.subjectWakeLimits, { perHour: 12, perDay: 40 })
  assert.ok((TOOL_CATEGORY_IDS as readonly string[]).includes('social'))
  assert.ok(EFFECTFUL_TOOL_CATEGORY_IDS.has('social'), 'a public reply is somebody else\'s to see and cannot be undone')
})

test('its config arm: suggest by default, strict, and nothing else', () => {
  const arm = internalEventConfigArm(COMMENTS)
  assert.deepEqual(arm.parse({ event: COMMENTS.name, endpointId: ENDPOINT }),
    { event: COMMENTS.name, endpointId: ENDPOINT, mode: 'suggest' })
  assert.equal(arm.safeParse({ event: COMMENTS.name, endpointId: ENDPOINT, mode: 'draft' }).success, false)
  assert.equal(arm.safeParse({ event: COMMENTS.name, endpointId: ENDPOINT, deleteComments: true }).success, false)
  assert.equal(arm.safeParse({ event: COMMENTS.name }).success, false, 'the channel is required')
})

test('its payload and summary carry ids, never words', () => {
  const payload = {
    endpointId: ENDPOINT, provider: 'facebook', postId: '101_5550001', commentId: '5550001_7770001',
    parentCommentId: null, permalink: 'https://www.facebook.com/harbourbooks/posts/5550001',
  }
  assert.deepEqual(SocialPageCommentPayloadSchema.parse(payload), payload)
  assert.equal(SocialPageCommentPayloadSchema.safeParse({ ...payload, text: 'Dobrý den' }).success, false)
  assert.equal(SocialPageCommentSummarySchema.safeParse({
    endpointId: ENDPOINT, postId: '101_5550001', commentId: '5550001_7770001', verb: 'add', authorName: 'Jana',
  }).success, false)
  assert.equal(SocialPageCommentSummarySchema.safeParse({
    endpointId: ENDPOINT, postId: '101_5550001', commentId: '5550001_7770001', verb: 'edited',
  }).success, false, 'only a new comment wakes')
})
