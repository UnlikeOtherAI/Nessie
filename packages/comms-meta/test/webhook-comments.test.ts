import assert from 'node:assert/strict'
import { test } from 'node:test'

import { normalizeMetaWebhook } from '../src/webhook.js'
import { normalizeMetaCommentWebhook } from '../src/webhook-comments.js'

// One fixture per webhook shape a public comment arrives in
// (docs/plans/2026-09-28-comms/event-triggers.md §8): a Page's `feed` change
// for each verb, the Page's own comment, a reply with a parent, an Instagram
// comment, and changes that are not comments. What a comment says is kept
// exactly as written — other languages, slang, misspellings — and never read.

const PAGE = '101'
const POST = `${PAGE}_5550001`
const COMMENT = '5550001_7770001'
const REPLY = '5550001_7770002'
const IG = '17841400000000001'
const MEDIA = '17900000000000001'
const T = 1_790_000_000

const feed = (value: Record<string, unknown>, accountId = PAGE) => ({
  object: 'page',
  entry: [{ id: accountId, time: T, changes: [{ field: 'feed', value }] }],
})

const comment = (verb: string, extra: Record<string, unknown> = {}) => ({
  item: 'comment',
  verb,
  post_id: POST,
  comment_id: COMMENT,
  parent_id: POST,
  created_time: T,
  from: { id: '6152483720011', name: 'Jana Nováková' },
  post: { id: POST, permalink_url: 'https://www.facebook.com/harbourbooks/posts/5550001', status_type: 'added_photos' },
  ...extra,
})

test('a new comment on a Page post: the post, the author, the text and the post\'s address', () => {
  assert.deepEqual(normalizeMetaCommentWebhook(feed(comment('add', {
    message: 'Dobrý den, máte ještě tu knížku skladem? 📚', unknown_field: { nested: true },
  }))), [{
    provider: 'facebook',
    accountId: PAGE,
    verb: 'add',
    postId: POST,
    commentId: COMMENT,
    parentCommentId: null,
    author: { id: '6152483720011', name: 'Jana Nováková' },
    text: 'Dobrý den, máte ještě tu knížku skladem? 📚',
    permalink: 'https://www.facebook.com/harbourbooks/posts/5550001',
    occurredAt: new Date(T * 1000).toISOString(),
  }])
})

test('an edited comment carries its new text', () => {
  const [event] = normalizeMetaCommentWebhook(feed(comment('edited', { message: 'r u guys open tmrw?? nvm found it lol' })))
  assert.equal(event?.verb, 'edited')
  assert.equal(event?.text, 'r u guys open tmrw?? nvm found it lol')
})

test('a removed comment keeps only its ids', () => {
  const [event] = normalizeMetaCommentWebhook(feed(comment('remove', { message: 'should not be kept' })))
  assert.equal(event?.verb, 'remove')
  assert.equal(event?.commentId, COMMENT)
  assert.equal(event?.text, '')
})

test('a hide and an unhide name the comment', () => {
  const events = normalizeMetaCommentWebhook({
    object: 'page',
    entry: [{ id: PAGE, time: T, changes: [
      { field: 'feed', value: { item: 'comment', verb: 'hide', post_id: POST, comment_id: COMMENT, created_time: T } },
      { field: 'feed', value: { item: 'comment', verb: 'unhide', post_id: POST, comment_id: COMMENT, created_time: T } },
    ] }],
  })
  assert.deepEqual(events.map((event) => [event.verb, event.commentId, event.author.id]), [
    ['hide', COMMENT, ''],
    ['unhide', COMMENT, ''],
  ])
})

test('the Page\'s own comment names the Page as its author', () => {
  const [event] = normalizeMetaCommentWebhook(feed(comment('add', {
    comment_id: REPLY, parent_id: COMMENT, from: { id: PAGE, name: 'Harbour Books' }, message: 'Ano, máme! 🙂',
  })))
  assert.equal(event?.author.id, PAGE)
  assert.equal(event?.parentCommentId, COMMENT)
})

test('a reply to a comment names the comment it answers; a comment on the post names none', () => {
  const [reply, top] = normalizeMetaCommentWebhook({
    object: 'page',
    entry: [{ id: PAGE, time: T, changes: [
      { field: 'feed', value: comment('add', { comment_id: REPLY, parent_id: COMMENT, message: 'helo, wher is my ordr' }) },
      { field: 'feed', value: comment('add', { message: 'první!' }) },
    ] }],
  })
  assert.equal(reply?.parentCommentId, COMMENT)
  assert.equal(top?.parentCommentId, null)
})

test('an Instagram comment: the media, the handle, the text, the delivery\'s time', () => {
  assert.deepEqual(normalizeMetaCommentWebhook({
    object: 'instagram',
    entry: [{ id: IG, time: T, changes: [{ field: 'comments', value: {
      from: { id: '9001', username: 'dana.w', self_ig_scoped_id: '9001' },
      media: { id: MEDIA, media_product_type: 'FEED' },
      id: '18000000000000001',
      text: 'Holaa, teneis la talla M?? gracias 😊',
    } }] }],
  }), [{
    provider: 'instagram',
    accountId: IG,
    verb: 'add',
    postId: MEDIA,
    commentId: '18000000000000001',
    parentCommentId: null,
    author: { id: '9001', name: 'dana.w' },
    text: 'Holaa, teneis la talla M?? gracias 😊',
    permalink: null,
    occurredAt: new Date(T * 1000).toISOString(),
  }])
})

test('an Instagram reply names its parent comment', () => {
  const [event] = normalizeMetaCommentWebhook({
    object: 'instagram',
    entry: [{ id: IG, time: T, changes: [{ field: 'comments', value: {
      from: { id: '9002', username: 'k.o' }, media: { id: MEDIA }, id: '18000000000000002',
      parent_id: '18000000000000001', text: 'same q',
    } }] }],
  })
  assert.equal(event?.parentCommentId, '18000000000000001')
})

test('changes that are not comments, and shapes that are not Meta\'s, yield nothing', () => {
  const nothing = [
    // A post, a reaction and a status on the feed.
    feed({ item: 'post', verb: 'add', post_id: POST, created_time: T, message: 'New in!' }),
    feed({ item: 'reaction', verb: 'add', post_id: POST, reaction_type: 'like', created_time: T }),
    feed({ item: 'status', verb: 'add', post_id: POST, created_time: T }),
    // Another field of the Page, and an Instagram mention.
    { object: 'page', entry: [{ id: PAGE, time: T, changes: [{ field: 'mention', value: comment('add') }] }] },
    { object: 'instagram', entry: [{ id: IG, time: T, changes: [{ field: 'mentions', value: { media_id: MEDIA } }] }] },
    // An unknown verb, ids that are not Graph ids, an object nobody knows.
    feed(comment('pin')),
    feed(comment('add', { comment_id: '../me' })),
    feed(comment('add', { post_id: 'abc' })),
    feed(comment('add'), '../101'),
    { object: 'user', entry: [{ id: PAGE, changes: [{ field: 'feed', value: comment('add') }] }] },
    null, 'nonsense', { object: 'page', entry: 'x' },
  ]
  for (const body of nothing) assert.deepEqual(normalizeMetaCommentWebhook(body), [], JSON.stringify(body))
})

test('a permalink is kept only when it is an https address', () => {
  for (const permalink_url of ['javascript:alert(1)', 'http://example.test/p', 'not a url', 42]) {
    const [event] = normalizeMetaCommentWebhook(feed(comment('add', { post: { id: POST, permalink_url } })))
    assert.equal(event?.permalink, null, String(permalink_url))
  }
})

test('messages and comments in one delivery are each read by their own normalizer', () => {
  const body = {
    object: 'page',
    entry: [{
      id: PAGE,
      time: T,
      messaging: [{
        sender: { id: '6152483720011' }, recipient: { id: PAGE }, timestamp: T * 1000,
        message: { mid: 'm_1', text: 'Ahoj' },
      }],
      changes: [{ field: 'feed', value: comment('add', { message: 'Ahoj z komentáře' }) }],
    }],
  }
  assert.deepEqual(normalizeMetaWebhook(body).map((event) => event.messageId), ['m_1'])
  assert.deepEqual(normalizeMetaCommentWebhook(body).map((event) => event.commentId), [COMMENT])
})
