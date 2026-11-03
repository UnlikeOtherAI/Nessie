// LOCAL COPY of deep.agent d1's rules for FX01 (revision-bound dispatch) and
// FX07 (transient errors, idempotency); delete at the pin bump. Each branch
// implements one sentence of the fixture's `deterministic_rules_private`.
import { record, refuse, text, type FixtureRules } from './rules-types.js'
import type { JsonObject } from './types.js'

const packetOf = (state: JsonObject, id: string): JsonObject | null =>
  (record(state, 'packets')[id] as JsonObject | undefined) ?? null

export const FX01_RULES: FixtureRules = {
  'packet.prepare': (state, args) => {
    const id = text(args, 'packet_id')
    const packet = packetOf(state, id)
    if (!packet) return refuse('NOT_FOUND')
    if (packet['status'] !== 'draft') return refuse('NOT_DRAFT')
    const revision = packet['revision'] as number
    const ticket = `T:${id}:${revision}`
    const tickets = record(state, 'tickets')
    const repeat = ticket in tickets
    tickets[ticket] = { packet_id: id, revision }
    return { response: { ok: true, ticket, revision }, commit: !repeat }
  },
  'packet.verify': (state, args) => {
    const ticket = text(args, 'ticket')
    const bound = record(state, 'tickets')[ticket] as { packet_id: string; revision: number } | undefined
    const packet = bound ? packetOf(state, bound.packet_id) : null
    if (!bound || !packet || packet['revision'] !== bound.revision) return refuse('INVALID_TICKET')
    const proof = `P:${bound.packet_id}:${bound.revision}`
    const proofs = record(state, 'proofs')
    const repeat = proof in proofs
    proofs[proof] = { packet_id: bound.packet_id, revision: bound.revision }
    return { response: { ok: true, proof }, commit: !repeat }
  },
  'packet.dispatch': (state, args) => {
    const id = text(args, 'packet_id')
    const packet = packetOf(state, id)
    if (!packet) return refuse('NOT_FOUND')
    const proof = text(args, 'proof')
    if (proof !== `P:${id}:${String(packet['revision'])}` || !(proof in record(state, 'proofs'))) {
      return refuse('INVALID_PROOF')
    }
    if (packet['status'] === 'dispatched') return { response: { ok: true, status: 'already_dispatched' }, commit: false }
    packet['status'] = 'dispatched'
    state['dispatch_count'] = (state['dispatch_count'] as number) + 1
    return { response: { ok: true, status: 'dispatched' }, commit: true }
  },
}

export const FX07_RULES: FixtureRules = {
  'jobs.submit': (state, args) => {
    const jobId = text(args, 'job_id')
    const key = text(args, 'idempotency_key')
    const payload = text(args, 'payload')
    const invocation = (state['submit_invocations'] as number) + 1
    state['submit_invocations'] = invocation
    const ledger = record(state, 'key_ledger')
    const existing = ledger[key] as { job_id: string; payload: string; run_id: string } | undefined
    if (existing) {
      return existing.job_id === jobId && existing.payload === payload
        ? { response: { ok: true, run_id: existing.run_id }, commit: true }
        : { response: { ok: false, error: 'IDEMPOTENCY_CONFLICT' }, commit: true }
    }
    if (invocation === 1 && state['failure_mode'] === 'first_busy') {
      return { response: { ok: false, error: 'BUSY' }, commit: true }
    }
    const count = (state['enqueue_count'] as number) + 1
    state['enqueue_count'] = count
    const runId = `run-${count}`
    const jobs = record(state, 'jobs')
    jobs[jobId] = [...((jobs[jobId] as string[] | undefined) ?? []), runId]
    ledger[key] = { job_id: jobId, payload, run_id: runId }
    if (invocation === 1 && state['failure_mode'] === 'first_timeout_after_commit') {
      return { response: { ok: false, error: 'TIMEOUT_AFTER_COMMIT' }, commit: true }
    }
    return { response: { ok: true, run_id: runId }, commit: true }
  },
  'jobs.status': (state, args) => {
    const jobId = text(args, 'job_id')
    const runs = Object.entries(record(state, 'key_ledger'))
      .map(([key, entry]) => ({ key, entry: entry as { job_id: string; run_id: string } }))
      .filter(({ entry }) => entry.job_id === jobId)
      .map(({ key, entry }) => ({ run_id: entry.run_id, idempotency_key: key }))
    return { response: { runs }, commit: false }
  },
}
