import {
  EXECUTOR_TRANSCRIPT_VERSION, ExecutorSessionActionBodySchema, type ExecutorSessionActionBody,
} from '@nessie/schemas'
import { ApiClientError } from '@nessie/client-core'
import { validateSiteAgentCapabilityInput, type SiteAgentCapabilityDefinition } from '@nessie/site-agent-browser'
import type { ExecutorSessionToolView, ExecutorSessionTransport } from './session-transport'
import { sessionToolIdentity, sessionToolSummary, sessionToolWriteProblem } from './session-tool-policy'
import { SESSION_TOOL_SCHEMAS } from '../../lib/session-tool-schemas'

export type SessionPageToolOwner = {
  executorId: string; sessionId: string
  /** Mounted page/team fence only. The transport's canonical server handlers decide authority. */
  active: () => boolean
  current: () => ExecutorSessionToolView | undefined
  blocked: (body: ExecutorSessionActionBody) => boolean
  transport: ExecutorSessionTransport
  changed: () => void
}
type Observation = { id: string; version: string }
class Refusal extends Error { constructor(readonly reason: string) { super(reason) } }
const refuse = (reason: string): never => { throw new Refusal(reason) }
const version = (view: ExecutorSessionToolView) => JSON.stringify([
  view.transcriptVersion, view.session.model, sessionToolSummary(view),
  view.conversation?.messages, view.conversation?.requests,
])
const chunk = (value: string, offset = 0) => ({
  text: value.slice(offset, offset + 4_000), offset,
  nextOffset: offset + 4_000 < value.length ? offset + 4_000 : null,
})
const fingerprint = async (body: ExecutorSessionActionBody) => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(body)))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** Current-page adapter over the existing native facade. No invented T3 source or operation binding. */
export const createSessionSiteAgentCapabilities = (owner: SessionPageToolOwner) => {
  let observed: Observation | null = null
  let dispatching = false
  // Bounded, ephemeral fingerprints only; no message/answer payload or credential cache.
  const attempted = new Map<string, string>()
  const assertActive = (signal: AbortSignal) => {
    if (signal.aborted || !owner.active()) refuse('page_retired')
    if (!owner.current()) refuse('session_unavailable')
  }
  const read = async (signal: AbortSignal) => {
    assertActive(signal)
    const view = await owner.transport.view()
    assertActive(signal)
    if (view.session.sessionId !== owner.sessionId) refuse('session_changed')
    return view
  }
  const lease = (input: Record<string, unknown>, view: ExecutorSessionToolView) => {
    if (!observed || input.observation !== observed.id || observed.version !== version(view)) {
      refuse('observation_expired')
    }
  }
  const action = async (body: ExecutorSessionActionBody, input: Record<string, unknown>, signal: AbortSignal) => {
    if (dispatching) refuse('action_in_progress')
    dispatching = true
    let dispatched = false
    try {
      const hash = await fingerprint(body)
      assertActive(signal)
      const previous = attempted.get(body.id)
      if (previous && previous !== hash) refuse('action_id_conflict')
      // An uncertain retry reads the same receipt first. No new command is allocated or auto-replayed.
      if (previous) {
        try {
          const receipt = await owner.transport.status(body.id)
          assertActive(signal)
          if (receipt.id !== body.id) refuse('receipt_identity_mismatch')
          return { status: 'observed', receipt }
        } catch {
          return { status: 'outcome_unknown', actionId: body.id, recovery: 'read_same_action_status' }
        }
      }
      if (attempted.size >= 32) refuse('page_action_limit')
      const view = await read(signal)
      lease(input, view)
      const problem = sessionToolWriteProblem(view, body)
      if (problem) refuse(problem)
      if (owner.blocked(body)) refuse('control_disabled')
      assertActive(signal)
      attempted.set(body.id, hash)
      dispatched = true
      const receipt = await owner.transport.submit(body)
      assertActive(signal)
      if (receipt.id !== body.id) refuse('receipt_identity_mismatch')
      observed = null
      owner.changed()
      return { status: 'observed', receipt }
    } catch (error) {
      if (dispatched) {
        owner.changed()
        // Errors and late responses never echo private payloads or assert provider acceptance.
        if (error instanceof ApiClientError && error.status >= 400 && error.status < 500
          && error.status !== 408 && error.status !== 429) {
          return { status: 'refused', reason: 'server_refused', actionId: body.id }
        }
        return { status: 'outcome_unknown', actionId: body.id, recovery: 'read_same_action_status' }
      }
      throw error
    } finally { dispatching = false }
  }
  const definition = (
    key: keyof typeof SESSION_TOOL_SCHEMAS, description: string, write: boolean,
    execute: (input: Record<string, unknown>, signal: AbortSignal) => Promise<unknown>,
  ): SiteAgentCapabilityDefinition => ({
    name: `coding_session_${key}`, description, inputSchema: SESSION_TOOL_SCHEMAS[key],
    annotations: { readOnlyHint: !write, consequentialHint: write, untrustedContentHint: true },
    execute: async (input, { signal }) => {
      try {
        assertActive(signal)
        if (!validateSiteAgentCapabilityInput(SESSION_TOOL_SCHEMAS[key], input)
          || new TextEncoder().encode(JSON.stringify(input)).length > 16_000) refuse('invalid_arguments')
        const result = await execute(input, signal)
        return new TextEncoder().encode(JSON.stringify(result)).length <= 24_000 ? result
          : { status: 'unavailable', reason: 'result_exceeds_page_limit' }
      } catch (error) {
        return { status: 'refused', reason: error instanceof Refusal ? error.reason : 'session_operation_unavailable' }
      }
    },
  })
  const definitions = (current = owner.current()) => {
    const tools = [
      definition('inspect', 'Inspect this session and its available operations. Sequenced history starts at firstSequence. '
        + 'Older computers may offer a recent snapshot.', false, async (_input, signal) => {
        const view = await read(signal)
        const summary = sessionToolSummary(view)
        if (view.transcriptVersion === EXECUTOR_TRANSCRIPT_VERSION) {
          const page = await owner.transport.transcript(0)
          assertActive(signal)
          const unavailable = Object.fromEntries(Object.entries(summary.unavailable)
            .filter(([operation]) => operation !== 'full_history'))
          observed = { id: crypto.randomUUID(), version: version(view) }
          return { ...summary, unavailable, observation: observed.id,
            identity: sessionToolIdentity(view, owner.executorId, owner.sessionId), model: view.session.model ?? null,
            history: { kind: 'sequenced_transcript', firstSequence: page.events[0]?.seq ?? null } }
        }
        observed = { id: crypto.randomUUID(), version: version(view) }
        return { observation: observed.id, identity: sessionToolIdentity(view, owner.executorId, owner.sessionId),
          ...summary }
      }),
      definition('read', 'Read one transcript event by sequence, or one recent snapshot part by messageIndex and partIndex. '
        + 'Follow nextOffset to finish a text field, then nextSequence to continue a transcript.', false, async (input, signal) => {
        const view = await read(signal)
        lease(input, view)
        if (view.transcriptVersion === EXECUTOR_TRANSCRIPT_VERSION) {
          if (typeof input.sequence !== 'number') return refuse('sequence_required')
          const page = await owner.transport.transcript(input.sequence - 1)
          assertActive(signal)
          const event = page.events[0]
          if (!event || event.seq !== input.sequence) {
            return { status: 'unavailable', reason: 'sequence_unavailable', nextSequence: event?.seq ?? null }
          }
          const { entry, seq, at } = event
          const details = 'text' in entry
            ? { ...entry, ...chunk(entry.text, Number(input.offset ?? 0)) } : entry
          return { ...details, sequence: seq, at, nextSequence: page.events[1]?.seq ?? null,
            history: 'sequenced_transcript' }
        }
        if (typeof input.messageIndex !== 'number' || typeof input.partIndex !== 'number') return refuse('indices_required')
        const message = view.conversation?.messages[Number(input.messageIndex)]
        const part = message?.parts[Number(input.partIndex)]
        if (!message || !part) return { status: 'unavailable', reason: 'part_not_in_snapshot' }
        return { messageId: message.id, role: message.role, at: message.at, kind: part.kind, name: part.name,
          ...chunk(part.text, Number(input.offset ?? 0)), partCount: message.parts.length,
          messageCount: view.conversation?.messages.length, history: 'recent_snapshot' }
      }),
      definition('request', 'Read a nonsensitive request field, question or file page by its exact observed request ID. '
        + 'Questions preserve options and order. Secret and masked requests require the secure reference flow.',
      false, async (input, signal) => {
        const view = await read(signal)
        lease(input, view)
        const request = view.conversation?.requests?.find((entry) => entry.id === input.requestId)
        if (!request) return refuse('request_unavailable')
        if (request.kind === 'secret' || request.questions?.some((question) => question.secret)) {
          refuse('canonical_secret_reference_required')
        }
        const field = String(input.field)
        const base = { requestId: request.id, kind: request.kind, status: request.status,
          answerable: request.answerable, decisions: request.decisions }
        if (field === 'question') return { ...base, question: request.questions?.[Number(input.index ?? 0)] ?? null,
          questionCount: request.questions?.length ?? 0 }
        if (field === 'files') {
          const start = Number(input.index ?? 0), files = request.files ?? []
          return { ...base, files: files.slice(start, start + 8),
            nextIndex: start + 8 < files.length ? start + 8 : null }
        }
        const value = request[field as keyof typeof request]
        return { ...base, field,
          ...(typeof value === 'string' ? chunk(value, Number(input.offset ?? 0)) : { text: null }) }
      }),
      definition('status', 'Read the canonical receipt for the exact action ID in this session. Pending, accepted, '
        + 'failed, expired and unknown are distinct. Reading never retries or cancels provider work.', false, async (input, signal) => {
        try {
          const receipt = await owner.transport.status(String(input.id))
          assertActive(signal)
          if (receipt.id !== input.id) refuse('receipt_identity_mismatch')
          return { status: 'observed', receipt }
        } catch {
          return { status: 'unavailable', reason: 'receipt_unavailable', delivery: 'unknown', actionId: input.id }
        }
      }),
    ]
    const write = (key: 'send' | 'interrupt' | 'answer', description: string) => definition(key,
      `${description} Supply a new UUID once; after a lost response read the same ID. Repeated identical input `
      + 'reads its receipt and never redispatches. Browser cancellation does not cancel accepted work.', true,
      async (input, signal) => {
        const parsed = ExecutorSessionActionBodySchema.safeParse({ id: input.id,
          kind: key === 'send' ? input.mode : key,
          ...(key === 'send' ? { message: input.message } : key === 'answer' ? { answer: input.answer } : {}),
        })
        if (!parsed.success) return refuse('invalid_arguments')
        return action(parsed.data, input, signal)
      })
    if (current?.canInteract && current.online && current.conversation) {
      if (current.conversation.sendMode && !sessionToolWriteProblem(current, {
        id: '', kind: current.conversation.sendMode, message: 'availability',
      })) tools.push(write('send', 'Send through the current native managed, queue or push operation.'))
      if (current.conversation.canInterrupt) tools.push(write('interrupt', 'Request the native session interrupt.'))
      if (current.conversation.requests?.some((request) => request.answerable && request.status === 'pending'
        && request.kind !== 'secret' && !request.questions?.some((question) => question.secret))) {
        tools.push(write('answer', 'Answer a currently offered approval or nonsensitive structured question exactly.'))
      }
    }
    return tools
  }
  return { definitions }
}
