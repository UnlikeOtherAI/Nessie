// X4: one session's full tool transcript and the identity its runs carried (README.md "Where the evidence comes from").
//
// `tool_calls` keeps only a 200-character input summary and a 1,200-character output preview
// (worker/src/run/execute/tool-events.ts, run-loop-lifecycle.ts). The full record is `run_context_evidence`
// (worker/src/run/execute/context-state-store.ts retainContextEvidence): gzip(JSON) payloads of two shapes —
//   { id, messages }  an admitted context group (context-controller.ts): ProviderMessage[] where an assistant turn
//                     carries toolCalls [{ toolCallId, toolName, arguments }] (the full arguments) and a `tool`
//                     message carries the model-visible result (cut at 32,000 characters);
//   { toolName, toolCallId, success, output, originalOutputs }  a tool's whole result (context-tool-evidence.ts),
//                     `originalOutputs` holding the uncut text when it was longer than 32,000 characters.
// Rows past the run's 32 MB allowance are retired (payload emptied); they are counted, never guessed at.
import { gunzipSync } from 'node:zlib'

import { uuidsIn } from './x4-census.mjs'

const text = (value) => (typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value))

/** The ordered transcript of `runIds` (in run order): context, calls with full arguments and outputs. */
export const loadTranscript = async (prisma, runIds) => {
  if (!runIds.length) return { calls: [], context: [], evidence: { rows: 0, retired: 0, undecodable: 0 } }
  const rows = await prisma.$queryRawUnsafe(`
    SELECT e.id::text AS id, e.run_id::text AS "runId", e.context_key AS "contextKey", e.payload, e.bytes,
      e.retired_at IS NOT NULL AS retired, r.created_at AS "runCreatedAt", e.created_at AS "createdAt"
    FROM run_context_evidence e JOIN runs r ON r.id = e.run_id
    WHERE e.run_id = ANY($1::uuid[]) ORDER BY r.created_at, e.created_at, e.id`, runIds)
  const evidence = { rows: rows.length, retired: 0, undecodable: 0, groups: 0, toolResults: 0 }
  const results = new Map()
  const events = []
  const seenCalls = new Set()
  const seenContext = new Set()
  for (const row of rows) {
    if (row.retired || !row.bytes) { evidence.retired += 1; continue }
    let payload
    try { payload = JSON.parse(gunzipSync(Buffer.from(row.payload)).toString('utf8')) } catch { evidence.undecodable += 1; continue }
    if (payload && typeof payload.toolCallId === 'string' && 'output' in payload) {
      evidence.toolResults += 1
      const originals = Array.isArray(payload.originalOutputs) ? payload.originalOutputs.map(text) : []
      results.set(payload.toolCallId, { toolName: payload.toolName, success: payload.success,
        output: originals.length ? originals.join('\n') : text(payload.output), uncut: originals.length > 0 })
      continue
    }
    if (!Array.isArray(payload?.messages)) continue
    evidence.groups += 1
    for (const message of payload.messages) {
      if (message?.role === 'assistant' && Array.isArray(message.toolCalls) && message.toolCalls.length) {
        const fresh = message.toolCalls.filter((call) => !seenCalls.has(call.toolCallId))
        if (!fresh.length) continue
        const turn = events.filter((event) => event.kind === 'turn').length
        events.push({ kind: 'turn', turn, runId: row.runId, text: text(message.content) })
        for (const call of fresh) {
          seenCalls.add(call.toolCallId)
          events.push({ kind: 'call', turn, runId: row.runId, toolCallId: call.toolCallId, toolName: call.toolName,
            arguments: call.arguments })
        }
      } else if (message?.role === 'tool') {
        if (!events.some((event) => event.kind === 'result' && event.toolCallId === message.toolCallId)) {
          events.push({ kind: 'result', runId: row.runId, toolCallId: message.toolCallId, text: text(message.content) })
        }
      } else if (message?.role) {
        const body = text(message.content)
        const seen = `${message.role}:${body}`
        if (!seenContext.has(seen)) {
          seenContext.add(seen)
          events.push({ kind: 'context', runId: row.runId, role: message.role, text: body })
        }
      }
    }
  }
  events.forEach((event, position) => { event.position = position })
  const calls = events.filter((event) => event.kind === 'call').map((call, order) => {
    const shown = events.find((event) => event.kind === 'result' && event.toolCallId === call.toolCallId)
    const full = results.get(call.toolCallId)
    return {
      order: order + 1, turn: call.turn, runId: call.runId, toolCallId: call.toolCallId, toolName: call.toolName,
      arguments: call.arguments, success: full?.success ?? null,
      output: full?.output ?? shown?.text ?? null,
      outputSource: full ? (full.uncut ? 'evidence-original' : 'evidence') : shown ? 'context-message' : 'missing',
      // Where the result entered the conversation; a result never shown sits just after its own call.
      resultPosition: shown?.position ?? call.position + 0.5,
      position: call.position,
    }
  })
  const context = events.filter((event) => event.kind === 'context' || event.kind === 'turn')
    .map(({ kind, role, text: body, position, runId }) => ({ kind, role: role ?? 'assistant', text: body, position, runId }))
  return { calls, context, evidence }
}

/** Every uuid in a call's arguments, with where it was first seen in the same session before the call. */
export const callProvenance = (transcript) => transcript.calls.map((call) => {
  const responses = new Set()
  for (const earlier of transcript.calls) {
    if (earlier.resultPosition < call.position && earlier.output) for (const id of uuidsIn(earlier.output)) responses.add(id)
  }
  const context = new Set()
  for (const item of transcript.context) if (item.position < call.position) for (const id of uuidsIn(item.text)) context.add(id)
  const ids = [...uuidsIn(JSON.stringify(call.arguments ?? {}))]
  return { order: call.order, toolName: call.toolName, ids: ids.map((id) => ({
    id, seenIn: responses.has(id) ? 'response' : context.has(id) ? 'context' : 'nowhere' })) }
})

/** Who each run acted as: the columns the grader's authority check reads. */
export const runIdentities = async (prisma, runIds) => (runIds.length ? prisma.$queryRawUnsafe(`
  SELECT r.id::text AS "runId", r.agent_id::text AS "agentId", a.agent_kind::text AS "agentKind",
    a.system_managed AS "systemManaged", r.principal_user_id::text AS "principalUserId",
    r.trigger_id::text AS "triggerId", r.trigger_delivery_id::text AS "triggerDeliveryId",
    r.authorization_origin AS "authorizationOrigin", r.status::text AS status,
    t.id::text AS "threadId", t.started_by_user_id::text AS "threadStartedBy", c.id::text AS "channelId",
    c.system_channel_type::text AS "channelSystemType", c.team_id::text AS "channelTeamId",
    c.project_id::text AS "channelProjectId", m.user_id::text AS "triggerMessageUserId", m.role::text AS "triggerMessageRole"
  FROM runs r JOIN agents a ON a.id = r.agent_id JOIN threads t ON t.id = r.thread_id JOIN channels c ON c.id = t.channel_id
  LEFT JOIN messages m ON m.id = r.trigger_message_id
  WHERE r.id = ANY($1::uuid[]) ORDER BY r.created_at, r.id`, runIds) : [])
