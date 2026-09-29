import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createMetaGraphClient } from '../src/client.js'
import { META_COMMENT_SCOPES } from '../src/client-comments.js'
import { MetaGraphError } from '../src/errors.js'
import { type CapturedRequest, config, fakeGraph, graphError, json } from './fake-graph.js'

// Answering and hiding a public comment (docs/plans/2026-09-28-comms/event-triggers.md
// §8): the edge each provider takes, the token only in the Authorization
// header, and what an answer without an id means.

const bodyOf = (request: CapturedRequest | undefined): unknown => JSON.parse(request?.body ?? 'null')

const assertCall = (request: CapturedRequest | undefined, path: string) => {
  assert.equal(request?.method, 'POST')
  assert.equal(request?.url.origin, 'https://graph.facebook.com')
  assert.equal(request?.url.pathname, path)
  assert.equal(request?.url.search, '')
  assert.equal(request?.headers.get('authorization'), 'Bearer page-token')
  assert.equal(request?.headers.get('content-type'), 'application/json')
}

test('a Facebook reply goes under the comment, an Instagram one to its replies', async () => {
  const graph = fakeGraph([json({ id: '5550001_9990001' }), json({ id: '18000000000000009' })])
  const client = createMetaGraphClient({ config, fetchImpl: graph.fetchImpl })
  assert.deepEqual(await client.replyToComment({
    provider: 'facebook', commentId: '5550001_7770001', pageToken: 'page-token', text: 'Ano, máme skladem 🙂',
  }), { commentId: '5550001_9990001' })
  assert.deepEqual(await client.replyToComment({
    provider: 'instagram', commentId: '18000000000000001', pageToken: 'page-token', text: 'Sí, la M está 😊',
  }), { commentId: '18000000000000009' })
  assertCall(graph.requests[0], '/v26.0/5550001_7770001/comments')
  assert.deepEqual(bodyOf(graph.requests[0]), { message: 'Ano, máme skladem 🙂' })
  assertCall(graph.requests[1], '/v26.0/18000000000000001/replies')
  assert.deepEqual(bodyOf(graph.requests[1]), { message: 'Sí, la M está 😊' })
})

test('hiding: Facebook sets is_hidden, Instagram sets hide', async () => {
  const graph = fakeGraph([json({ success: true }), json({ success: true }), json({ success: false })])
  const client = createMetaGraphClient({ config, fetchImpl: graph.fetchImpl })
  await client.setCommentHidden({ provider: 'facebook', commentId: '5550001_7770001', pageToken: 'page-token', hidden: true })
  await client.setCommentHidden({ provider: 'instagram', commentId: '18000000000000001', pageToken: 'page-token', hidden: false })
  await assert.rejects(
    client.setCommentHidden({ provider: 'facebook', commentId: '5550001_7770001', pageToken: 'page-token', hidden: true }),
    (error: unknown) => error instanceof MetaGraphError && error.code === 'PROVIDER_REJECTED',
  )
  assertCall(graph.requests[0], '/v26.0/5550001_7770001')
  assert.deepEqual(bodyOf(graph.requests[0]), { is_hidden: true })
  assertCall(graph.requests[1], '/v26.0/18000000000000001')
  assert.deepEqual(bodyOf(graph.requests[1]), { hide: false })
})

test('a reply Meta took without naming it may have been posted: its outcome is unknown', async () => {
  const graph = fakeGraph([json({}), graphError(500, 2), graphError(400, 100)])
  const client = createMetaGraphClient({ config, fetchImpl: graph.fetchImpl })
  const reply = () => client.replyToComment({
    provider: 'facebook', commentId: '5550001_7770001', pageToken: 'page-token', text: 'Díky!',
  })
  for (const expected of ['DELIVERY_UNKNOWN', 'DELIVERY_UNKNOWN', 'PROVIDER_REJECTED'] as const) {
    await assert.rejects(reply(), (error: unknown) => error instanceof MetaGraphError && error.code === expected)
  }
})

test('an id that is not a comment id never becomes a request path', async () => {
  const graph = fakeGraph([])
  const client = createMetaGraphClient({ config, fetchImpl: graph.fetchImpl })
  for (const commentId of ['../me', '5550001_7770001/likes', '1_2_3', '']) {
    await assert.rejects(client.replyToComment({ provider: 'facebook', commentId, pageToken: 't', text: 'x' }),
      (error: unknown) => error instanceof MetaGraphError && error.code === 'PROVIDER_REJECTED')
  }
  assert.equal(graph.requests.length, 0)
})

test('the comment scopes each provider needs beyond messaging', () => {
  assert.deepEqual(META_COMMENT_SCOPES, {
    facebook: ['pages_read_user_content', 'pages_manage_engagement'],
    instagram: ['instagram_manage_comments'],
  })
})
