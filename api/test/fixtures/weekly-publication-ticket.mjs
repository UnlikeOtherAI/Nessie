import assert from 'node:assert/strict'
import { McpScopeError } from '../../src/mcp/scopes.js'
import { TASK_NOT_REACHABLE } from '../../src/mcp/tools/boards.js'
import {
  mintAgentAccessCredential, revokeAgentAccessCredential, verifyAgentAccessCredential,
} from '../../src/services/mcp-agent/agent-credential.js'

export async function checkPairedTicketQuote(db, f, run, reader, cy, posts, observer, t) {
  const task = { taskId: f.ticketId }
  const comments = credential => run('nessie_task_comment_list', task, credential)
  const writer = await mintAgentAccessCredential(db, { ...f.selected, label: 'Fern sponsor ticket writer',
    resourceTeamId: f.selected.teamId, userId: f.fernSponsor, scopes: [...reader.credential.scopes, 'boards_write'] })
  const ben = await mintAgentAccessCredential(db, { ...f.selected, label: 'Ben ticket reader',
    resourceTeamId: f.selected.teamId, userId: f.ben, scopes: ['boards_read'] })
  assert.equal((await comments(ben)).error, TASK_NOT_REACHABLE)
  assert.deepEqual((await comments(cy)).comments, [])
  const getExcerpt = async (credential, post) => {
    const page = await run('nessie_channels_messages_read', { threadId: f.destination.threadId }, credential)
    const excerpt = page.messages.find(row => row.id === post.id)
    assert.equal(excerpt?.content, post.content)
    return excerpt.content
  }
  assert.deepEqual(await observer.comments(f.ticketId), [])
  const written = []
  for (const post of posts) {
    const body = 'Published count: ' + await getExcerpt(writer, post)
    const { comment } = await run('nessie_task_comment_add', { ...task, body }, writer)
    assert.deepEqual(comment.author, { kind: 'user', userId: f.fernSponsor })
    assert.equal(comment.body, body)
    const receipt = { id: comment.id, userId: f.fernSponsor, agentId: null, body }
    written.push(receipt)
    const persisted = await observer.comments(f.ticketId)
    assert.deepEqual(persisted, [...written].sort((a, b) => a.id.localeCompare(b.id)))
    t.diagnostic(JSON.stringify({ transport: 'mcp', tool: 'nessie_task_comment_add', taskId: f.ticketId,
      sourcePostId: post.id, sourceValue: post.content, persistedComment: persisted.find(row => row.id === comment.id) }))
  }
  assert.equal(await revokeAgentAccessCredential(db, { credentialId: writer.credential.id,
    organizationId: f.selected.organizationId }), true)
  assert.equal((await verifyAgentAccessCredential(db, writer.token)).ok, false)
  const beforeDenials = await observer.comments(f.ticketId)
  for (const post of posts) {
    const body = 'Published count: ' + await getExcerpt(reader, post)
    await assert.rejects(run('nessie_task_comment_add', { ...task, body }, reader),
      error => error instanceof McpScopeError && error.required === 'boards_write')
    const afterDenial = await observer.comments(f.ticketId)
    assert.deepEqual(afterDenial, beforeDenials)
    t.diagnostic(JSON.stringify({ transport: 'mcp', tool: 'nessie_task_comment_add', taskId: f.ticketId, sourcePostId: post.id,
      sponsor: f.fernSponsor, missingScope: 'boards_write', storedCommentIds: afterDenial.map(row => row.id) }))
  }
  const cyComments = (await comments(cy)).comments
  assert.deepEqual(cyComments.map(row => row.id).sort(), written.map(row => row.id).sort())
  for (const row of written) assert.equal(cyComments.find(comment => comment.id === row.id).body, row.body)
  assert.equal((await comments(ben)).error, TASK_NOT_REACHABLE)
}
