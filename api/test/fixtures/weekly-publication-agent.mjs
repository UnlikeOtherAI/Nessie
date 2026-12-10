import assert from 'node:assert/strict'
import { BUILTIN_TOOL_DEFINITIONS, createPgPool } from '@nessie/runtime'
import { buildAgentActorContext } from '@nessie/team-admin/agent-run-start'
import { createAgentMessage } from '../../../worker/src/run/execute/agent-message.js'
import { loadRunContext } from '../../../worker/src/run/execute/run-context.js'
import { loadToolSelection } from '../../../worker/src/run/execute/tool-registry.js'
import { dispatchMessageReadTool } from '../../../worker/src/run/message-read-dispatch.js'
import { authorizeToolCall } from '../../../worker/src/run/tool-policy.js'
import { canary } from './weekly-publication-seed.js'

export async function nativeFernReadsAndQuotes(db, f, post) {
  const agent = await db.agent.findUniqueOrThrow({ where: { id: f.fern } })
  const run = await db.run.create({ data: { agentId: agent.id, threadId: f.destination.threadId, status: 'running' } })
  const task = await db.task.create({ data: { organizationId: f.selected.organizationId, agentId: agent.id,
    projectId: f.selected.projectId, runId: run.id } })
  const actorContext = buildAgentActorContext({ ...f.selected, ...f.destination, agentId: agent.id, taskId: task.id,
    source: 'scheduler' })
  const runContext = await loadRunContext(db, { runId: run.id, taskId: task.id, actorContext })
  assert.ok(runContext)
  assert.equal(actorContext.actor.actorType, 'agent')
  assert.equal(runContext.run.principalUserId, null)
  assert.ok(!actorContext.actionContext.effectiveUserId)
  assert.ok(runContext.boundAgentIds.includes(agent.id))
  const selection = await loadToolSelection(db, runContext)
  const can = id => authorizeToolCall(id, selection.allowedBuiltinIds, BUILTIN_TOOL_DEFINITIONS, agent.toolPolicy,
    agent.parentAgentId, agent.agentKind)
  for (const id of ['message_search', 'message_history']) assert.deepEqual(can(id), { allowed: true }, id)
  for (const id of ['calendar_list', 'calendar_events_list']) assert.equal(can(id).allowed, false, id)
  for (const id of ['ticket_read', 'ticket_update']) {
    assert.deepEqual(can(id), { allowed: false, reason: 'personal_assistant_only' }, id)
  }
  const pool = createPgPool(process.env.DATABASE_URL, { min: 0, max: 2 })
  try {
    const context = { ...runContext, actorContext, agentKind: agent.agentKind, agentId: agent.id,
      prisma: db, memoryCaptureConfig: { pool } }
    const read = async (name, args) => {
      const result = await dispatchMessageReadTool(name, args, context, name)
      assert.equal(result?.success, true, result?.output)
      return result.output
    }
    const search = await read('message_search', { query: post.content })
    assert.ok(search.includes(post.id))
    for (const hidden of [f.twinMessageId, f.sameTeamTwinMessageId, canary]) assert.ok(!search.includes(hidden))
    for (const room of [f.twin, f.sameTeamTwin, f.dm]) {
      const page = await read('message_history', { channelId: room.channelId })
      assert.match(page, /not one you can read/)
    }
    const history = await read('message_history', { channelId: f.destination.channelId })
    const lines = history.split('\n')
    const row = lines.findIndex(line => line.endsWith('messageId=' + post.id))
    assert.ok(row >= 0, history)
    const value = lines[row + 2].trim()
    assert.equal(value, post.content)
    const content = 'Fern quotes the published count: ' + value
    const quote = await createAgentMessage(db, runContext, { role: 'assistant', content, agentId: agent.id,
      rootMessageId: post.id, threadId: f.destination.threadId })
    assert.equal(quote.content, content)
    return quote
  } finally {
    await pool.end()
  }
}
