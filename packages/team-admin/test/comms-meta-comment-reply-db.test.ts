import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { MetaGraphError } from '@nessie/comms-meta'

import { importCommsMetaComments } from '../src/comms-meta-comment-intake.js'
import {
  CommsMetaCommentError,
  sendCommsMetaCommentReply,
  setCommsMetaCommentHidden,
} from '../src/comms-meta-comment-reply.js'
import { allowComments, commentEvent } from './comms-meta-comment-support.js'
import {
  fakeMetaClient,
  META_TEST_ENCRYPTION,
  withMetaChannel,
  type MetaChannelFixture,
} from './comms-meta-support.js'

// A public reply follows the messages' order (docs/plans/2026-09-28-comms/event-triggers.md
// §8): claimed under the post's limits, `dispatching` before Meta is called,
// settled by Meta's answer or by the account's own echo — and an uncertain one
// is never sent again.

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const LIMITS = { perHour: 8, perDay: 30 }

/** A customer's comment on a post of the fixture's Page, stored; answers its row. */
const storedComment = async (fixture: MetaChannelFixture, post: string, commentId: string, extra = {}) => {
  await importCommsMetaComments(fixture.prisma, {
    endpointId: fixture.facebookEndpointId,
    events: [commentEvent(fixture, { postId: post, commentId, ...extra })],
  })
  return fixture.prisma.commsMetaComment.findFirstOrThrow({
    where: { endpointId: fixture.facebookEndpointId, externalCommentId: commentId },
  })
}

const refusedWith = (code: string) => (error: unknown) =>
  error instanceof CommsMetaCommentError && error.code === code

const reply = (
  fixture: MetaChannelFixture,
  meta: ReturnType<typeof fakeMetaClient>,
  input: { commentRowId: string; text: string; key?: string; agentId?: string; limits?: typeof LIMITS },
) => sendCommsMetaCommentReply(fixture.prisma, {
  organizationId: fixture.organizationId,
  endpointId: fixture.facebookEndpointId,
  commentRowId: input.commentRowId,
  text: input.text,
  idempotencyKey: input.key ?? randomUUID(),
  author: { kind: 'agent', agentId: input.agentId ?? randomUUID(), approvedByUserId: null },
  limits: input.limits ?? LIMITS,
}, { encryptionSecret: META_TEST_ENCRYPTION, client: meta.client })

databaseTest('a reply is dispatching before Meta is called, then sent under the comment and answers it', async () => {
  await withMetaChannel(async (fixture) => {
    await allowComments(fixture)
    const post = `${fixture.pageId}_2001`
    const comment = await storedComment(fixture, post, '2001_1', { text: 'Máte otevřeno i v neděli?' })
    const key = randomUUID()
    const meta = fakeMetaClient({
      replyToComment: async () => {
        const row = await fixture.prisma.commsMetaComment.findUniqueOrThrow({ where: { sendKey: key } })
        assert.equal(row.deliveryState, 'dispatching', 'marked before Meta is called')
        assert.notEqual(row.dispatchedAt, null)
        return { commentId: '2001_9' }
      },
    })
    assert.deepEqual(await reply(fixture, meta, { commentRowId: comment.id, text: 'V neděli ne, jinak 9–17 🙂', key }),
      { deliveryState: 'sent', commentId: '2001_9' })
    assert.deepEqual(meta.callsTo('replyToComment').map((call) => call.input), [{
      provider: 'facebook', commentId: '2001_1', pageToken: fixture.pageToken, text: 'V neděli ne, jinak 9–17 🙂',
    }])
    const sent = await fixture.prisma.commsMetaComment.findUniqueOrThrow({ where: { sendKey: key } })
    assert.deepEqual([sent.deliveryState, sent.externalCommentId, sent.byPage, sent.parentCommentId],
      ['sent', '2001_9', true, '2001_1'])
    const answered = await fixture.prisma.commsMetaComment.findUniqueOrThrow({ where: { id: comment.id } })
    assert.notEqual(answered.answeredAt, null)
    // Meta's echo of the reply is the account's own comment: it is the row already there.
    let woken = 0
    await importCommsMetaComments(fixture.prisma, {
      endpointId: fixture.facebookEndpointId,
      events: [commentEvent(fixture, {
        postId: post, commentId: '2001_9', parentCommentId: '2001_1',
        author: { id: fixture.pageId, name: 'Harbour Books' }, text: 'V neděli ne, jinak 9–17 🙂',
      })],
      onEligibleComment: async () => { woken += 1 },
    })
    assert.equal(woken, 0)
    assert.equal(await fixture.prisma.commsMetaComment.count({ where: { externalPostId: post } }), 2)
  })
})

databaseTest('a reply to a reply goes under the comment it answers', async () => {
  await withMetaChannel(async (fixture) => {
    await allowComments(fixture)
    const post = `${fixture.pageId}_2002`
    await storedComment(fixture, post, '2002_1')
    const nested = await storedComment(fixture, post, '2002_2', { parentCommentId: '2002_1', text: 'same q lol' })
    const meta = fakeMetaClient({ replyToComment: async () => ({ commentId: '2002_9' }) })
    await reply(fixture, meta, { commentRowId: nested.id, text: 'Ano!' })
    assert.equal((meta.callsTo('replyToComment')[0]?.input as { commentId: string }).commentId, '2002_1')
  })
})

databaseTest('an echo that races ahead of Meta\'s answer leaves one row, Nessie\'s', async () => {
  await withMetaChannel(async (fixture) => {
    await allowComments(fixture)
    const post = `${fixture.pageId}_2003`
    const comment = await storedComment(fixture, post, '2003_1')
    const key = randomUUID()
    const meta = fakeMetaClient({
      replyToComment: async () => {
        await importCommsMetaComments(fixture.prisma, {
          endpointId: fixture.facebookEndpointId,
          events: [commentEvent(fixture, {
            postId: post, commentId: '2003_9', parentCommentId: '2003_1',
            author: { id: fixture.pageId, name: 'Harbour Books' }, text: 'Díky za dotaz!',
          })],
        })
        return { commentId: '2003_9' }
      },
    })
    await reply(fixture, meta, { commentRowId: comment.id, text: 'Díky za dotaz!', key })
    const rows = await fixture.prisma.commsMetaComment.findMany({ where: { externalCommentId: '2003_9' } })
    assert.equal(rows.length, 1)
    assert.equal(rows[0]?.sendKey, key)
    assert.equal(rows[0]?.deliveryState, 'sent')
  })
})

databaseTest('an uncertain reply is never sent again, and the account\'s echo settles it', async () => {
  await withMetaChannel(async (fixture) => {
    await allowComments(fixture)
    const post = `${fixture.pageId}_2004`
    const comment = await storedComment(fixture, post, '2004_1')
    const key = randomUUID()
    const meta = fakeMetaClient({
      replyToComment: async () => { throw new MetaGraphError({ code: 'DELIVERY_UNKNOWN', httpStatus: 502 }) },
    })
    const text = 'Ozveme se vám zprávou 🙂'
    await assert.rejects(reply(fixture, meta, { commentRowId: comment.id, text, key }), refusedWith('DELIVERY_UNKNOWN'))
    assert.equal((await fixture.prisma.commsMetaComment.findUniqueOrThrow({ where: { sendKey: key } })).deliveryState,
      'delivery_unknown')
    // The same call again — a resumed run: reported, never sent a second time.
    assert.deepEqual(await reply(fixture, meta, { commentRowId: comment.id, text, key }),
      { deliveryState: 'delivery_unknown', commentId: null })
    assert.equal(meta.callsTo('replyToComment').length, 1)
    // Meta did post it: the account's echo, the same text under the same comment, settles the row.
    await importCommsMetaComments(fixture.prisma, {
      endpointId: fixture.facebookEndpointId,
      events: [commentEvent(fixture, {
        postId: post, commentId: '2004_9', parentCommentId: '2004_1',
        author: { id: fixture.pageId, name: 'Harbour Books' }, text,
      })],
    })
    const settled = await fixture.prisma.commsMetaComment.findUniqueOrThrow({ where: { sendKey: key } })
    assert.deepEqual([settled.deliveryState, settled.externalCommentId], ['sent', '2004_9'])
    assert.equal(await fixture.prisma.commsMetaComment.count({ where: { externalPostId: post } }), 2)
    assert.deepEqual(await reply(fixture, meta, { commentRowId: comment.id, text, key }),
      { deliveryState: 'sent', commentId: '2004_9' })
  })
})

databaseTest('agents reply under one post only as often as its limits allow; another post is counted apart', async () => {
  await withMetaChannel(async (fixture) => {
    await allowComments(fixture)
    const post = `${fixture.pageId}_2005`
    const comment = await storedComment(fixture, post, '2005_1')
    const other = await storedComment(fixture, `${fixture.pageId}_2006`, '2006_1')
    let next = 0
    const meta = fakeMetaClient({ replyToComment: async () => ({ commentId: `2005_${(next += 1) + 100}` }) })
    const limits = { perHour: 2, perDay: 3 }
    await reply(fixture, meta, { commentRowId: comment.id, text: 'Jedna', limits })
    await reply(fixture, meta, { commentRowId: comment.id, text: 'Dvě', limits })
    await assert.rejects(reply(fixture, meta, { commentRowId: comment.id, text: 'Tři', limits }),
      refusedWith('REPLY_LIMIT_REACHED'))
    assert.equal(meta.callsTo('replyToComment').length, 2, 'the refused reply reached nobody')
    assert.equal((await reply(fixture, meta, { commentRowId: other.id, text: 'Jinde', limits })).deliveryState, 'sent')
  })
})

databaseTest('a reply is refused without the comment permissions, on a removed comment, on a channel not sending, and when too long', async () => {
  await withMetaChannel(async (fixture) => {
    const post = `${fixture.pageId}_2007`
    const comment = await storedComment(fixture, post, '2007_1')
    const meta = fakeMetaClient()
    await assert.rejects(reply(fixture, meta, { commentRowId: comment.id, text: 'Ahoj' }), refusedWith('RECONNECT_FOR_COMMENTS'))
    await allowComments(fixture)
    await assert.rejects(reply(fixture, meta, { commentRowId: comment.id, text: 'x'.repeat(8_001) }), refusedWith('REPLY_TOO_LONG'))
    await fixture.prisma.commsEndpoint.update({ where: { id: fixture.facebookEndpointId }, data: { status: 'read_only' } })
    await assert.rejects(reply(fixture, meta, { commentRowId: comment.id, text: 'Ahoj' }), refusedWith('CHANNEL_NOT_SENDING'))
    await fixture.prisma.commsEndpoint.update({ where: { id: fixture.facebookEndpointId }, data: { status: 'active' } })
    await importCommsMetaComments(fixture.prisma, {
      endpointId: fixture.facebookEndpointId,
      events: [commentEvent(fixture, { postId: post, commentId: '2007_1', verb: 'remove', text: '' })],
    })
    await assert.rejects(reply(fixture, meta, { commentRowId: comment.id, text: 'Ahoj' }), refusedWith('COMMENT_REMOVED'))
    assert.equal(meta.callsTo('replyToComment').length, 0)
  })
})

databaseTest('hiding a comment asks Meta, then marks it; without the permissions it asks nobody', async () => {
  await withMetaChannel(async (fixture) => {
    const comment = await storedComment(fixture, `${fixture.pageId}_2008`, '2008_1', { text: 'KUPTE LEVNÉ HODINKY >>> spam' })
    const meta = fakeMetaClient({ setCommentHidden: async () => undefined })
    const hide = (hidden: boolean) => setCommsMetaCommentHidden(fixture.prisma, {
      organizationId: fixture.organizationId, endpointId: fixture.facebookEndpointId, commentRowId: comment.id, hidden,
    }, { encryptionSecret: META_TEST_ENCRYPTION, client: meta.client })
    await assert.rejects(hide(true), refusedWith('RECONNECT_FOR_COMMENTS'))
    await allowComments(fixture)
    const hiddenAt = async () =>
      (await fixture.prisma.commsMetaComment.findUniqueOrThrow({ where: { id: comment.id } })).hiddenAt
    await hide(true)
    assert.notEqual(await hiddenAt(), null)
    await hide(false)
    assert.equal(await hiddenAt(), null)
    assert.deepEqual(meta.callsTo('setCommentHidden').map((call) => (call.input as { hidden: boolean }).hidden), [true, false])
  })
})
