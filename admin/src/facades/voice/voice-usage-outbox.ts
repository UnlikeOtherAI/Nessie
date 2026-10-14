import { isCurrentTeamContent, readTeamContentContext, scopedContentStorageKey, type TeamContentContext } from '../../lib/team-content-context'

/** A per-team persisted queue of client usage telemetry. Failed reports stay visible
 * for reconciliation; client counts do not establish paid provider cost. */

const STORAGE_KEY = 'nessie.voice.usage-outbox'
const TRANSCRIPT_KEY = 'nessie.voice.transcript-outbox'
export type UsageReport = {
  voiceSessionId: string
  ledgerSessionId?: string
  sequence: number
  model: string
  usage: Record<string, unknown> | null
  complete: boolean
  deliveryState?: 'pending' | 'failed'
  failureStatus?: number
}

export const USAGE_OUTBOX_UNREADABLE =
  'Saved call usage could not be read on this device. Restore browser storage before another call.'

const read = (context: TeamContentContext): UsageReport[] => {
  const key = scopedContentStorageKey(STORAGE_KEY, context)
  if (!key) return []
  let raw: string | null
  try {
    raw = window.localStorage.getItem(key)
  } catch {
    throw new Error(USAGE_OUTBOX_UNREADABLE)
  }
  if (raw === null) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) throw new Error(USAGE_OUTBOX_UNREADABLE)
    return parsed as UsageReport[]
  } catch {
    throw new Error(USAGE_OUTBOX_UNREADABLE)
  }
}

export const assertUsageOutboxReadable = (context = readTeamContentContext()): void => {
  read(context)
}

const write = (entries: UsageReport[], context: TeamContentContext): boolean => {
  try {
    const key = scopedContentStorageKey(STORAGE_KEY, context)
    if (!key) return false
    window.localStorage.setItem(key, JSON.stringify(entries))
    return true
  } catch {
    return false
  }
}

export const enqueueUsageReport = (report: UsageReport, context = readTeamContentContext()): boolean => {
  const entries = read(context)
  // The server is idempotent on (session, sequence), but replaying a duplicate
  // wastes a request per turn on a flaky connection, so drop it here too.
  const exists = entries.some(
    (entry) =>
      entry.voiceSessionId === report.voiceSessionId && entry.sequence === report.sequence,
  )
  if (exists) return true
  return write([...entries, report], context)
}

export const pendingUsageReports = (context = readTeamContentContext()): UsageReport[] =>
  // Ascending sequence per session keeps replay deterministic. Ledger accepts
  // earlier unseen reports even when a later report was already delivered.
  read(context).sort((a, b) =>
    a.voiceSessionId === b.voiceSessionId
      ? a.sequence - b.sequence
      : a.voiceSessionId.localeCompare(b.voiceSessionId),
  )

export const removeUsageReport = (
  voiceSessionId: string, sequence: number, context = readTeamContentContext(),
): void => {
  write(
    read(context).filter(
      (entry) => !(entry.voiceSessionId === voiceSessionId && entry.sequence === sequence),
    ),
    context,
  )
}

export type UsageDrainDeps = {
  /** Posts one report; resolves on acceptance, rejects to keep it queued. */
  send: (report: UsageReport) => Promise<{ acceptedSequence: number; complete: boolean }>
}

/**
 * Drains deliverable reports while preserving failed reports for reconciliation.
 * A later report from the same call cannot silently leap over a failure;
 * an unrelated call can still deliver its own reports.
 */
export const drainUsageOutbox = async (deps: UsageDrainDeps, context = readTeamContentContext()): Promise<void> => {
  const blockedSessions = new Set<string>()
  for (const report of pendingUsageReports(context)) {
    if (!isCurrentTeamContent(context)) return
    if (blockedSessions.has(report.voiceSessionId)) continue
    if (report.deliveryState === 'failed') {
      blockedSessions.add(report.voiceSessionId)
      continue
    }
    try {
      const acknowledgement = await deps.send(report)
      if (!acknowledgement || !Number.isSafeInteger(acknowledgement.acceptedSequence)
        || acknowledgement.acceptedSequence !== report.sequence
        || typeof acknowledgement.complete !== 'boolean'
        || (report.complete && !acknowledgement.complete)) {
        throw new Error('Usage report was not acknowledged')
      }
      if (!isCurrentTeamContent(context)) return
      removeUsageReport(report.voiceSessionId, report.sequence, context)
    } catch (error) {
      if (!isCurrentTeamContent(context)) return
      blockedSessions.add(report.voiceSessionId)
      const status = (error as { status?: unknown } | null)?.status
      if (typeof status === 'number' && status >= 400 && status < 500
        && status !== 408 && status !== 429) {
        write(read(context).map((entry) => entry.voiceSessionId === report.voiceSessionId
          && entry.sequence === report.sequence
          ? { ...entry, deliveryState: 'failed' as const, failureStatus: status }
          : entry), context)
      }
    }
  }
}

/**
 * A call record waiting to be written.
 *
 * The transcript only exists on the device that heard the call, so a tab that
 * dies mid-call is the one case where the record is unrecoverable. Buffering
 * it beside the usage reports means the next visit writes it — the server
 * accepts a record for an ended call precisely so this can work.
 */
export type PendingTranscript = {
  voiceSessionId: string
  lines: Array<{ speaker: 'user' | 'assistant'; text: string; atMs: number }>
  durationMs: number
}

const readTranscripts = (context: TeamContentContext): PendingTranscript[] => {
  try {
    const key = scopedContentStorageKey(TRANSCRIPT_KEY, context)
    if (!key) return []
    const raw = window.localStorage.getItem(key)
    if (raw === null) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as PendingTranscript[]) : []
  } catch {
    return []
  }
}

const writeTranscripts = (entries: PendingTranscript[], context: TeamContentContext): void => {
  try {
    const key = scopedContentStorageKey(TRANSCRIPT_KEY, context)
    if (!key) return
    window.localStorage.setItem(key, JSON.stringify(entries.slice(-10)))
  } catch {
    // A call that cannot buffer its record still completes.
  }
}

/** Records the in-progress transcript, replacing any earlier snapshot of it. */
export const stashTranscript = (entry: PendingTranscript, context = readTeamContentContext()): void => {
  writeTranscripts([
    ...readTranscripts(context).filter((held) => held.voiceSessionId !== entry.voiceSessionId),
    entry,
  ], context)
}

export const clearTranscript = (voiceSessionId: string, context = readTeamContentContext()): void => {
  writeTranscripts(readTranscripts(context).filter((held) => held.voiceSessionId !== voiceSessionId), context)
}

export const pendingTranscripts = (context = readTeamContentContext()): PendingTranscript[] => readTranscripts(context)

/**
 * Submits buffered call records.
 *
 * A permanent rejection drops the entry: the commonest is the server already
 * holding a record for that call, which means the work is done, not lost.
 */
export const drainTranscriptOutbox = async (deps: {
  send: (entry: PendingTranscript) => Promise<void>
}, context = readTeamContentContext()): Promise<void> => {
  for (const entry of readTranscripts(context)) {
    if (!isCurrentTeamContent(context)) return
    try {
      await deps.send(entry)
      if (!isCurrentTeamContent(context)) return
      clearTranscript(entry.voiceSessionId, context)
    } catch (error) {
      if (!isCurrentTeamContent(context)) return
      const status = (error as { status?: unknown } | null)?.status
      if (typeof status === 'number' && status >= 400 && status < 500) {
        clearTranscript(entry.voiceSessionId, context)
        continue
      }
      return
    }
  }
}
