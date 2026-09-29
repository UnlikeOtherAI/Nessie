import assert from 'node:assert/strict'
import test from 'node:test'

import type { MetaCommentEvent } from '@nessie/comms-meta'

import {
  importCommsMetaComments,
  type CommsMetaCommentArrival,
} from '../src/comms-meta-comment-intake.js'
import { connectionAllowsComments } from '../src/comms-meta-comment-reach.js'
import { commentEvent } from './comms-meta-comment-support.js'
import { graphId, withMetaChannel, type MetaChannelFixture } from './comms-meta-support.js'

// Public comments into the comment store (docs/plans/2026-09-28-comms/event-triggers.md
// §8): a customer's comment stored once and handed on with ids only, the
// account's own comment stored as the account's — marking its parent answered
// and handing on nothing — and every later verb applied to what is stored.

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const rowOf = (fixture: MetaChannelFixture, commentId: string) =>
  fixture.prisma.commsMetaComment.findFirstOrThrow({
    where: { endpointId: fixture.facebookEndpointId, externalCommentId: commentId },
  })

databaseTest('a customer comment is stored once and handed on once, with ids only', async () => {
  await withMetaChannel(async (fixture) => {
    const post = `${fixture.pageId}_1001`
    const arrivals: CommsMetaCommentArrival[] = []
    const events = [commentEvent(fixture, { postId: post, commentId: '1001_1', text: 'helo, wher is my ordr???' })]
    const intake = () => importCommsMetaComments(fixture.prisma, {
      endpointId: fixture.facebookEndpointId,
      events,
      onEligibleComment: async (_tx, arrival) => { arrivals.push(arrival) },
    })
    assert.deepEqual(await intake(), { stored: 1, updated: 0 })
    // The same delivery again: nothing new, nobody woken twice.
    assert.deepEqual(await intake(), { stored: 0, updated: 0 })
    const row = await rowOf(fixture, '1001_1')
    assert.equal(arrivals.length, 1)
    assert.deepEqual(arrivals[0], {
      organizationId: fixture.organizationId,
      endpointId: fixture.facebookEndpointId,
      commentRowId: row.id,
      postId: post,
      commentId: '1001_1',
      parentCommentId: null,
      provider: 'facebook',
      permalink: 'https://www.facebook.com/harbourbooks/posts/5550001',
    })
    assert.equal(JSON.stringify(arrivals[0]).includes('ordr'), false, 'the words stay in the store')
    assert.equal(row.text, 'helo, wher is my ordr???')
    assert.equal(row.byPage, false)
    assert.equal(row.answeredAt, null)
    assert.equal(row.authorName, 'Jana Nováková')
  })
})

databaseTest('the account\'s own comment is stored as its own, answers its parent and wakes nobody', async () => {
  await withMetaChannel(async (fixture) => {
    const post = `${fixture.pageId}_1002`
    let woken = 0
    const onEligibleComment = async () => { woken += 1 }
    await importCommsMetaComments(fixture.prisma, {
      endpointId: fixture.facebookEndpointId,
      events: [commentEvent(fixture, { postId: post, commentId: '1002_1', text: 'r u open tmrw??' })],
      onEligibleComment,
    })
    await importCommsMetaComments(fixture.prisma, {
      endpointId: fixture.facebookEndpointId,
      events: [commentEvent(fixture, {
        postId: post, commentId: '1002_2', parentCommentId: '1002_1',
        author: { id: fixture.pageId, name: 'Harbour Books' }, text: 'Yes, 9 to 5 🙂',
      })],
      onEligibleComment,
    })
    assert.equal(woken, 1, 'only the customer\'s comment woke anybody')
    const own = await rowOf(fixture, '1002_2')
    assert.equal(own.byPage, true)
    assert.equal(own.sendKey, null, 'written outside Nessie')
    assert.notEqual((await rowOf(fixture, '1002_1')).answeredAt, null)
  })
})

databaseTest('an edit, a hide, an unhide and a removal change what is stored; an unknown comment has nothing to change', async () => {
  await withMetaChannel(async (fixture) => {
    const post = `${fixture.pageId}_1003`
    const endpointId = fixture.facebookEndpointId
    const change = (verb: MetaCommentEvent['verb'], extra: Partial<MetaCommentEvent> = {}) =>
      importCommsMetaComments(fixture.prisma, {
        endpointId, events: [commentEvent(fixture, { postId: post, commentId: '1003_1', verb, ...extra })],
      })
    await change('add', { text: 'první!' })
    assert.deepEqual(await change('edited', { text: 'první!! (upraveno)' }), { stored: 0, updated: 1 })
    assert.equal((await rowOf(fixture, '1003_1')).text, 'první!! (upraveno)')
    assert.notEqual((await rowOf(fixture, '1003_1')).editedAt, null)
    await change('hide', { text: '' })
    assert.notEqual((await rowOf(fixture, '1003_1')).hiddenAt, null)
    await change('unhide', { text: '' })
    assert.equal((await rowOf(fixture, '1003_1')).hiddenAt, null)
    await change('remove', { text: '' })
    const removed = await rowOf(fixture, '1003_1')
    assert.notEqual(removed.removedAt, null)
    assert.equal(removed.text, '', 'a removed comment keeps no text')
    const unknown = await importCommsMetaComments(fixture.prisma, {
      endpointId, events: [commentEvent(fixture, { postId: post, commentId: '1003_9', verb: 'edited', text: 'x' })],
    })
    assert.deepEqual(unknown, { stored: 0, updated: 0 })
    assert.equal(await fixture.prisma.commsMetaComment.count({ where: { endpointId, externalCommentId: '1003_9' } }), 0)
  })
})

databaseTest('an Instagram comment is stored on the Instagram channel; another account\'s is ignored', async () => {
  await withMetaChannel(async (fixture) => {
    const media = graphId()
    const arrivals: CommsMetaCommentArrival[] = []
    const outcome = await importCommsMetaComments(fixture.prisma, {
      endpointId: fixture.instagramEndpointId,
      events: [
        commentEvent(fixture, {
          provider: 'instagram', accountId: fixture.instagramAccountId, postId: media, commentId: graphId(),
          author: { id: graphId(), name: 'dana.w' }, text: 'Holaa, teneis la talla M?? 😊', permalink: null,
        }),
        // Another account's comment, and a Facebook event on the Instagram channel.
        commentEvent(fixture, { provider: 'instagram', accountId: graphId(), postId: media, commentId: graphId() }),
        commentEvent(fixture, { postId: media, commentId: graphId() }),
      ],
      onEligibleComment: async (_tx, arrival) => { arrivals.push(arrival) },
    })
    assert.deepEqual(outcome, { stored: 1, updated: 0 })
    assert.equal(arrivals[0]?.provider, 'instagram')
    assert.equal(arrivals[0]?.endpointId, fixture.instagramEndpointId)
    assert.equal(arrivals[0]?.permalink, null)
  })
})

databaseTest('a failure in the storing transaction takes the comment with it, so the retry wakes it again', async () => {
  await withMetaChannel(async (fixture) => {
    const post = `${fixture.pageId}_1004`
    const events = [commentEvent(fixture, { postId: post, commentId: '1004_1' })]
    await assert.rejects(importCommsMetaComments(fixture.prisma, {
      endpointId: fixture.facebookEndpointId,
      events,
      onEligibleComment: async () => { throw new Error('the wake could not be written') },
    }), /could not be written/)
    assert.equal(await fixture.prisma.commsMetaComment.count({ where: { externalPostId: post } }), 0)
    let woken = 0
    await importCommsMetaComments(fixture.prisma, {
      endpointId: fixture.facebookEndpointId, events, onEligibleComment: async () => { woken += 1 },
    })
    assert.equal(woken, 1)
  })
})

test('a connection allows comments only with every comment permission its provider needs', () => {
  const messaging = ['pages_messaging', 'instagram_manage_messages']
  assert.equal(connectionAllowsComments({ grantedScopes: messaging }, 'facebook'), false)
  assert.equal(connectionAllowsComments({ grantedScopes: [...messaging, 'pages_read_user_content'] }, 'facebook'), false)
  assert.equal(connectionAllowsComments({
    grantedScopes: [...messaging, 'pages_read_user_content', 'pages_manage_engagement'],
  }, 'facebook'), true)
  assert.equal(connectionAllowsComments({ grantedScopes: [...messaging, 'instagram_manage_comments'] }, 'instagram'), true)
})
