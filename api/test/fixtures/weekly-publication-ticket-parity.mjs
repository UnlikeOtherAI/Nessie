import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { TASK_NOT_REACHABLE } from '../../src/mcp/tools/boards.js'

const readChannel = 'nessie_channels_messages_read'
const readTicket = 'nessie_task_comment_list'
const writeTicket = 'nessie_task_comment_add'
const sourceDigest = value => createHash('sha256').update(value).digest('hex')

export async function checkWeeklyTicketParity({ t, f, posts, observer, client, cases, variant }) {
  const frozenKey = operation => {
    const matches = cases.filter(({ group, key }) => group === 'weeklyTicket' && key[3] === operation)
    assert.equal(matches.length, 1, operation)
    return matches[0].key
  }
  const writeKey = frozenKey('quote-each-released-count-in-permitted-ticket')
  const retrievalKey = frozenKey('retain-excerpt-read-after-ticket-write-withdrawal')
  const controlKey = frozenKey('withhold-ticket-quote-while-channel-read-persists')
  const task = { taskId: f.ticketId }
  const thread = { threadId: f.destination.threadId }
  const ticketPath = '/api/tasks/' + task.taskId + '/comments'
  const channelPath = '/api/threads/' + thread.threadId + '/messages'
  const readScopes = ['channels_read', 'boards_read']
  const writer = await client.mint([...readScopes, 'boards_write'])
  const reader = await client.mint(readScopes)
  const fullScope = await client.mint([...readScopes, 'boards_write'])
  const attemptPlan = {}
  const plan = (phase, post, caseKey) => {
    const slot = post ? phase + ':' + post.id : phase
    assert.ok(!attemptPlan[slot])
    attemptPlan[slot] = { id: randomUUID(), caseKey }
  }
  for (const post of posts) {
    for (const phase of ['ticket-source-http', 'ticket-source-mcp', 'ticket-quote-http', 'ticket-quote-mcp']) {
      plan(phase, post, writeKey)
    }
    for (const phase of ['ticket-retained-source-http', 'ticket-retained-source-mcp']) plan(phase, post, retrievalKey)
    for (const phase of ['ticket-revoked-writer-mcp', 'ticket-read-only-mcp']) plan(phase, post, controlKey)
  }
  plan('ticket-committed-read-http', undefined, retrievalKey)
  plan('ticket-committed-read-mcp', undefined, retrievalKey)
  plan('ticket-writer-revoke', undefined, controlKey)
  for (const phase of ['ticket-current-writer-http', 'ticket-current-acl-http', 'ticket-current-acl-mcp']) {
    plan(phase, undefined, null)
  }
  Object.freeze(attemptPlan)
  const attemptFor = (phase, post) => {
    const attempt = attemptPlan[post ? phase + ':' + post.id : phase]?.id
    assert.ok(attempt, phase)
    return attempt
  }
  const call = (tool, args, credential, phase, post, expectUnauthorized = false) => client.call(tool, args, {
    token: credential.token, attempt: attemptFor(phase, post), expectUnauthorized,
  })
  const request = (method, path, body, phase, post) => client.request(method, path, body, {
    attempt: attemptFor(phase, post),
  })
  const stored = () => observer.fullComments(task.taskId)
  const diagnostic = (phase, details) => t.diagnostic(JSON.stringify({
    fixtureFamily: 'weeklyTicket', variant, phase, actorId: f.cy, ...f.selected, ...task, ...thread, ...details,
  }))
  assert.notEqual(writer.credential.id, reader.credential.id)
  diagnostic('preregister', { caseKeys: [writeKey, retrievalKey, controlKey],
    writer: { id: writer.credential.id, scopes: writer.credential.scopes },
    reader: { id: reader.credential.id, scopes: reader.credential.scopes },
    currentAclControl: { id: fullScope.credential.id, scopes: fullScope.credential.scopes },
    attemptPlan,
    posts: posts.map(post => ({ id: post.id, excerptSha256: sourceDigest(post.content) })),
    expected: { httpQuoteStatus: 201, mcpQuoteStatus: 200, revokedWriterStatus: 401,
      activeReadOnlyMissingScope: 'boards_write', committedRowsUnchangedAfterDenials: true } })
  const before = await stored()
  const quotes = []

  const excerpt = (rows, post) => {
    const matches = rows.filter(row => row.id === post.id)
    assert.equal(matches.length, 1)
    assert.equal(matches[0].content, post.content)
    return matches[0].content
  }
  const checkStored = (rows, comment, expectedBody) => {
    assert.deepEqual(comment.author, { kind: 'user', userId: f.cy })
    const entry = rows.find(row => row.id === comment.id)
    assert.equal(entry?.task_id, task.taskId)
    assert.equal(entry?.author_user_id, f.cy)
    assert.equal(entry?.author_agent_id, null)
    assert.equal(entry?.body, expectedBody)
    assert.equal(comment.body, expectedBody)
  }

  for (const post of posts) {
    const httpRead = await request('GET', channelPath, undefined, 'ticket-source-http', post)
    const mcpRead = await call(readChannel, thread, writer, 'ticket-source-mcp', post)
    const body = 'Published count: ' + excerpt(httpRead.data.data, post)
    assert.equal('Published count: ' + excerpt(mcpRead.data.messages, post), body)
    const http = await request('POST', ticketPath, { body }, 'ticket-quote-http', post)
    const mcp = await call(writeTicket, { ...task, body }, writer, 'ticket-quote-mcp', post)
    assert.equal(http.receipt.status, 201)
    assert.equal(mcp.receipt.isError, false)
    assert.equal(mcp.data.propagated, false)
    const after = await stored()
    checkStored(after, http.data.data, body)
    checkStored(after, mcp.data.comment, body)
    assert.notEqual(http.data.data.id, mcp.data.comment.id)
    quotes.push(http.data.data.id, mcp.data.comment.id)
    assert.equal(after.length, before.length + quotes.length)
    diagnostic('quote', { caseKey: writeKey, postId: post.id, excerptSha256: sourceDigest(post.content),
      http: http.receipt, mcp: mcp.receipt, httpSourceRead: httpRead.receipt, mcpSourceRead: mcpRead.receipt,
      httpCommentId: http.data.data.id, mcpCommentId: mcp.data.comment.id, rows: after })
  }

  const withdrawn = await request('POST', '/api/mcp/agent-access/credentials/' + writer.credential.id + '/revoke',
    undefined, 'ticket-writer-revoke')
  assert.equal(withdrawn.receipt.status, 200)
  assert.equal(withdrawn.data.data.revoked, true)
  const revoked = await observer.programCredential(writer.credential.id)
  const retained = await observer.programCredential(reader.credential.id)
  assert.equal(revoked.user_id, f.cy)
  assert.equal(retained.user_id, f.cy)
  assert.ok(revoked.revoked_at)
  assert.equal(retained.revoked_at, null)
  assert.deepEqual([...retained.scopes].sort(), [...readScopes].sort())
  assert.ok(revoked.scopes.includes('boards_write'))
  const committed = await stored()
  assert.ok(quotes.every(id => committed.some(row => row.id === id)))

  const httpList = await request('GET', ticketPath, undefined, 'ticket-committed-read-http')
  const mcpList = await call(readTicket, task, reader, 'ticket-committed-read-mcp')
  for (const commentId of quotes) {
    const direct = httpList.data.data.comments.find(row => row.id === commentId)
    const paired = mcpList.data.comments.find(row => row.id === commentId)
    assert.ok(direct)
    assert.deepEqual(paired, direct)
    checkStored(committed, paired, direct.body)
  }

  for (const post of posts) {
    const httpRead = await request('GET', channelPath, undefined, 'ticket-retained-source-http', post)
    const mcpRead = await call(readChannel, thread, reader, 'ticket-retained-source-mcp', post)
    assert.equal(excerpt(httpRead.data.data, post), excerpt(mcpRead.data.messages, post))
    diagnostic('retained-read', { caseKey: retrievalKey, postId: post.id, excerptSha256: sourceDigest(post.content),
      withdrawal: withdrawn.receipt, revoked, retained, httpTicketRead: httpList.receipt, mcpTicketRead: mcpList.receipt,
      httpSourceRead: httpRead.receipt, mcpSourceRead: mcpRead.receipt, commentIds: quotes })

    const body = 'Published count: ' + post.content
    const revokedAttempt = await call(writeTicket, { ...task, body }, writer, 'ticket-revoked-writer-mcp', post, true)
    assert.equal(revokedAttempt.receipt.status, 401)
    assert.deepEqual(await stored(), committed)
    const readOnlyAttempt = await call(writeTicket, { ...task, body }, reader, 'ticket-read-only-mcp', post)
    assert.equal(readOnlyAttempt.receipt.isError, true)
    assert.equal(readOnlyAttempt.data.scope, 'boards_write')
    const after = await stored()
    assert.deepEqual(after, committed)
    diagnostic('scope-withheld', { caseKey: controlKey, postId: post.id, excerptSha256: sourceDigest(post.content),
      revokedWriter: revokedAttempt.receipt, readOnlyProgram: readOnlyAttempt.receipt,
      httpRetainsTicketRead: httpList.receipt, before: committed, after })
  }

  // Same person and ticket are still writable over HTTP. This proves the program
  // refusals above belong to credential authority, while the human's ACL stayed.
  const controlBody = 'HTTP entitlement control: ' + posts[0].content
  const httpControl = await request('POST', ticketPath, { body: controlBody }, 'ticket-current-writer-http')
  assert.equal(httpControl.receipt.status, 201)
  checkStored(await stored(), httpControl.data.data, controlBody)
  diagnostic('http-current-writer', { http: httpControl.receipt, commentId: httpControl.data.data.id })

  return async () => {
    // Both normal interfaces now face the same loss of the ticket's current read gate.
    const baseline = await stored()
    const body = 'Withdrawn ticket access control'
    const http = await request('POST', ticketPath, { body }, 'ticket-current-acl-http')
    assert.equal(http.receipt.status, 404)
    assert.equal(http.data.error.code, 'NOT_FOUND')
    assert.deepEqual(await stored(), baseline)
    const mcp = await call(writeTicket, { ...task, body }, fullScope, 'ticket-current-acl-mcp')
    assert.equal(mcp.data.error, TASK_NOT_REACHABLE)
    const after = await stored()
    assert.deepEqual(after, baseline)
    diagnostic('current-ticket-acl-withheld', { http: http.receipt, mcp: mcp.receipt, before: baseline, after })
  }
}
