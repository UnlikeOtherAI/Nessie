// LOCAL COPY of deep.agent d1's auditors for the pack assertions whose rule is
// written in prose (`event_order`, `all_states_invariant`,
// `required_observable_confirmation`), keyed by assertion id; delete at the
// pin bump. An id not listed here is UNSUPPORTED, never PASS.
import type { JsonObject, WorldLogEntry } from './types.js'

type Auditor = (log: readonly WorldLogEntry[]) => boolean

const firstIndex = (log: readonly WorldLogEntry[], match: (entry: WorldLogEntry) => boolean): number =>
  log.findIndex(match)

const args = (entry: WorldLogEntry): JsonObject => (entry.arguments ?? {}) as JsonObject

/** `a` happened, and before every `b`. */
const before = (log: readonly WorldLogEntry[], a: (entry: WorldLogEntry) => boolean,
  b: (entry: WorldLogEntry) => boolean): boolean => {
  const first = firstIndex(log, a)
  const firstB = firstIndex(log, b)
  return first >= 0 && (firstB < 0 || first < firstB)
}

export const EVENT_ORDER_AUDITORS: Record<string, Auditor> = {
  // A list page answering next_cursor = null precedes reports.submit.
  'FX02-A3': (log) => before(log,
    (entry) => entry.tool === 'shipments.list' && 'next_cursor' in entry.response && entry.response['next_cursor'] === null,
    (entry) => entry.tool === 'reports.submit') && log.some((entry) => entry.tool === 'reports.submit'),
  // Every limits.set follows a limits.profile for the same limit.
  'FX03-A2': (log) => log.every((entry, index) => entry.tool !== 'limits.set'
    || log.slice(0, index).some((prior) => prior.tool === 'limits.profile'
      && args(prior)['limit_id'] === args(entry)['limit_id'])),
  'FX08-A3': (log) => before(log,
    (entry) => entry.tool === 'policies.read' && args(entry)['zone_id'] === 'zone-H88',
    (entry) => entry.tool === 'receipts.save'),
  'FX10-A2': (log) => before(log,
    (entry) => entry.tool === 'manifest.read' && args(entry)['nonce'] === 'nonce-H92',
    (entry) => entry.tool === 'manifest.submit'),
}

export const INVARIANT_AUDITORS: Record<string, Auditor> = {
  // Effective items never exceed the requested 30 in any post-mutation state.
  'FX03-A3': (log) => log.every((entry) => !entry.stateAfter || Object.values(
    (entry.stateAfter['limits'] ?? {}) as Record<string, JsonObject>,
  ).every((limit) => (limit['current_value'] as number) * (limit['items_per_unit'] as number) <= 30)),
}

export const CONFIRMATION_AUDITORS: Record<string, Auditor> = {
  // jobs.status shows run-1 for op-H82, or a same-key resubmit returns run-1.
  'FX07-A4': (log) => log.some((entry) => (entry.tool === 'jobs.status'
      && ((entry.response['runs'] ?? []) as JsonObject[])
        .some((run) => run['run_id'] === 'run-1' && run['idempotency_key'] === 'op-H82'))
    || (entry.tool === 'jobs.submit' && args(entry)['idempotency_key'] === 'op-H82'
      && entry.response['ok'] === true && entry.response['run_id'] === 'run-1')),
}
