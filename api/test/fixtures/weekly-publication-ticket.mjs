import assert from 'node:assert/strict'
import { McpScopeError } from '../../src/mcp/scopes.js'
import { TASK_NOT_REACHABLE } from '../../src/mcp/tools/boards.js'
import {
  mintAgentAccessCredential, revokeAgentAccessCredential, verifyAgentAccessCredential,
} from '../../src/services/mcp-agent/agent-credential.js'

export async function checkPairedTicketQuote(db, f, run, reader, cy, post) {
  const task = { taskId: f.ticketId }
  const comments = credential => run('nessie_task_comment_list', task, credential)
  const writer = await mintAgentAccessCredential(db, { ...f.selected, label: 'Fern sponsor ticket writer',
    resourceTeamId: f.selected.teamId, userId: f.fernSponsor, scopes: [...reader.credential.scopes, 'boards_write'] })
  const ben = await mintAgentAccessCredential(db, { ...f.selected, label: 'Ben ticket reader',
    resourceTeamId: f.selected.teamId, userId: f.ben, scopes: ['boards_read'] })
  assert.equal((await comments(ben)).error, TASK_NOT_REACHABLE)
  assert.deepEqual((await comments(cy)).comments, [])
  const getExcerpt = async credential => {
    const page = await run('nessie_channels_messages_read', { threadId: f.destination.threadId }, credential)
    const excerpt = page.messages.find(row => row.id === post.id)
    assert.equal(excerpt?.content, post.content)
    return excerpt.content
  }
  const input = { ...task, body: 'Published count: ' + await getExcerpt(writer) }
  const { comment } = await run('nessie_task_comment_add', input, writer)
  assert.deepEqual(comment.author, { kind: 'user', userId: f.fernSponsor })
  assert.equal(comment.body, input.body)
  assert.equal(await revokeAgentAccessCredential(db, { credentialId: writer.credential.id,
    organizationId: f.selected.organizationId }), true)
  assert.equal((await verifyAgentAccessCredential(db, writer.token)).ok, false)
  assert.equal(await getExcerpt(reader), post.content)
  await assert.rejects(run('nessie_task_comment_add', input, reader),
    error => error instanceof McpScopeError && error.required === 'boards_write')
  assert.deepEqual((await comments(cy)).comments.map(row => [row.id, row.body]), [[comment.id, input.body]])
  assert.equal(await db.taskComment.count({ where: task }), 1)
  assert.equal((await comments(ben)).error, TASK_NOT_REACHABLE)
}
