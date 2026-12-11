import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'

const manifest = JSON.parse(readFileSync(new URL('./weekly-publication-recipient-keys.json', import.meta.url), 'utf8'))

export async function checkWeeklyChannelParity({ t, client, f, observer, grant, fire, consent, beforeDeparture }) {
  const { firstWednesday, secondWednesday } = f
  const { threadId, channelId } = f.destination
  const path = '/api/threads/' + threadId + '/messages'
  const readTool = 'nessie_channels_messages_read'
  const writeTool = 'nessie_channels_message_send'
  const initialRuns = await observer.runIds(threadId)
  for (const at of [firstWednesday, secondWednesday]) {
    assert.deepEqual(await fire(at), { reads: 1, writes: 1 })
  }
  const posts = await observer.messages(threadId)
  assert.deepEqual(posts.map(row => row.content).sort(), ['17', '29'])
  assert.ok(posts.every(row => row.agentId === f.publisher && row.rootMessageId === null))
  const cases = manifest.cases.filter(row => row.group === 'weeklyCopy')
  assert.equal(cases.length, 10)
  const attempts = cases.flatMap(row => posts.map(post => ({
    key: row.key, postId: post.id, attempt: randomUUID(),
  })))
  t.diagnostic(JSON.stringify({ fixtureFamily: 'weeklyCopy', phase: 'freeze', attempts,
    actorId: f.cy, ...f.selected, channelId, threadId, triggerId: f.triggerId, grantId: grant.id }))
  const attemptFor = (surface, operation, postId) => {
    const occurrence = attempts.find(item => item.key[1] === surface && item.key[3] === operation && item.postId === postId)
    assert.ok(occurrence)
    return { attempt: occurrence.attempt }
  }
  const passed = new Set()
  const receipt = (surface, operation, post, response, effect) => {
    assert.equal(response.receipt.attempt, attemptFor(surface, operation, post.id).attempt)
    const index = cases.findIndex(({ key }) => key[1] === surface && key[3] === operation)
    assert.ok(index >= 0)
    const row = cases[index]
    passed.add(JSON.stringify(row.key))
    t.diagnostic(JSON.stringify({ ...row, grantId: grant.id, channelId, threadId,
      sourcePostId: post.id, sourceValue: post.content, ...response.receipt, effect }))
  }
  const reads = async (operation, allowed) => {
    for (const post of posts) {
      const http = await client.request('GET', path + '/' + post.id, undefined, attemptFor('http', operation, post.id))
      assert.equal(http.receipt.status, allowed ? 200 : 404)
      if (allowed) {
        assert.equal(http.data.data.message.id, post.id)
        assert.equal(http.data.data.message.content, post.content)
      } else {
        assert.equal(http.data.error.code, 'THREAD_NOT_FOUND')
      }
      receipt('http', operation, post, http, allowed ? { id: post.id, content: post.content } : null)
      const paired = await client.call(readTool, { threadId }, attemptFor('mcp', operation, post.id))
      if (allowed) {
        assert.equal(paired.data.messages.find(row => row.id === post.id)?.content, post.content)
      } else {
        assert.equal(paired.data.code, 'NOT_FOUND')
        assert.equal(paired.data.messages, undefined)
      }
      receipt('mcp', operation, post, paired, allowed ? { id: post.id, content: post.content } : null)
      for (const privateId of [grant.id, f.calendarId, f.twinMessageId, f.sameTeamTwinMessageId]) {
        assert.ok(!JSON.stringify(http.data).includes(privateId))
        assert.ok(!JSON.stringify(paired.data).includes(privateId))
      }
    }
  }

  await reads('read-released-integer', true)
  await consent(false)
  const [withdrawn] = await observer.grants(f.triggerId)
  assert.equal(withdrawn.id, grant.id)
  assert.ok(withdrawn.withdrawnAt instanceof Date)
  await reads('read-released-copy-after-grant-withdrawal', true)

  const quote = async (post, surface, allowed) => {
    const content = surface + ' quoted count ' + post.content
    const payload = { content, rootMessageId: post.id }
    const before = await observer.messages(threadId)
    const http = surface === 'http-thread-reply'
    const operation = allowed ? 'quote-committed-count-in-original-post-thread'
      : 'withhold-quote-after-destination-membership-withdrawal'
    const attempt = attemptFor(surface, operation, post.id)
    const reply = http ? await client.request('POST', path, payload, attempt)
      : await client.call(writeTool, { threadId, ...payload }, attempt)
    const after = await observer.messages(threadId)
    const added = after.filter(row => !before.some(previous => previous.id === row.id))
    if (allowed) {
      if (http) assert.ok([200, 201].includes(reply.receipt.status))
      else assert.equal(reply.receipt.isError, false)
      const data = http ? reply.data.data : reply.data
      const id = http ? data.message?.id ?? data.id : data.messageId
      assert.equal(typeof id, 'string')
      assert.deepEqual(added, [{ id, rootMessageId: post.id, userId: f.cy, agentId: null, content }])
    } else {
      if (http) {
        assert.equal(reply.receipt.status, 404)
        assert.equal(reply.data.error.code, 'THREAD_NOT_FOUND')
      } else {
        assert.equal(reply.data.code, 'NOT_FOUND')
      }
      assert.deepEqual(after, before)
    }
    receipt(surface, operation, post, reply, { priorIds: before.map(row => row.id), added })
  }
  for (const post of posts) {
    await quote(post, 'http-thread-reply', true)
    await quote(post, 'mcp-channel-send', true)
  }
  const checkCurrentTicketAcl = await beforeDeparture?.(posts, manifest.cases)
  const left = await client.request('DELETE', '/api/channels/' + channelId + '/members/' + f.cy)
  assert.equal(left.receipt.status, 204)
  t.diagnostic(JSON.stringify({ control: 'recipient-left-destination', ...left.receipt, channelId }))
  await reads('read-copy-after-membership-change', false)
  await checkCurrentTicketAcl?.()
  for (const post of posts) {
    const retained = await client.request('GET', path + '/' + post.id, undefined, { userId: f.ada })
    assert.equal(retained.receipt.status, 200)
    assert.equal(retained.data.data.message.content, post.content)
    t.diagnostic(JSON.stringify({ control: 'released-copy-still-exists', ...retained.receipt, postId: post.id }))
    await quote(post, 'http-thread-reply', false)
    await quote(post, 'mcp-channel-send', false)
  }
  assert.equal(passed.size, cases.length)
  const finalRuns = await observer.runIds(threadId)
  assert.deepEqual(finalRuns, initialRuns)
  t.diagnostic(JSON.stringify({ fixtureFamily: 'weeklyCopy', phase: 'complete', uniqueKeys: passed.size,
    threadId, initialRuns, finalRuns }))
}
