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
const usageDrains = new Map<string, Promise<void>>()

export const drainUsageOutbox = async (deps: UsageDrainDeps, context = readTeamContentContext(),
  onlySession?: string): Promise<void> => {
  const sessions = new Set(pendingUsageReports(context).map(report => report.voiceSessionId))
  for (const sessionId of sessions) {
    if (onlySession && sessionId !== onlySession) continue
    const key = JSON.stringify([context.generation, sessionId])
    // Re-read after the preceding sender. A turn may have queued its final report while it was running.
    const previous = usageDrains.get(key)
    const drain = (previous ?? Promise.resolve()).catch(() => undefined)
      .then(() => drainSessionUsage(deps, context, sessionId))
    usageDrains.set(key, drain)
    try { await drain } finally { if (usageDrains.get(key) === drain) usageDrains.delete(key) }
  }
}

const drainSessionUsage = async (
  deps: UsageDrainDeps, context: TeamContentContext, sessionId: string,
): Promise<void> => {
  for (const report of pendingUsageReports(context).filter(entry => entry.voiceSessionId === sessionId)) {
    if (!isCurrentTeamContent(context) || (report.deliveryState === 'failed' && report.failureStatus !== 409)) return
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
      const status = (error as { status?: unknown } | null)?.status
      if (typeof status === 'number' && status >= 400 && status < 500
        && status !== 408 && status !== 409 && status !== 429) {
        write(read(context).map((entry) => entry.voiceSessionId === report.voiceSessionId
          && entry.sequence === report.sequence
          ? { ...entry, deliveryState: 'failed' as const, failureStatus: status }
          : entry), context)
      }
      return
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
  endedFor?: 'credits_exhausted'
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

// A live tab checkpoints after every turn. Another tab can recover that checkpoint
// when the owner closes, but only the owner knows when the conversation is finished.
const transcriptOwners = new Set<string>()
const transcriptLockName = (context: TeamContentContext, sessionId: string) =>
  JSON.stringify(['nessie.voice.transcript', context.key, sessionId])

export const holdLiveTranscript = (context: TeamContentContext, sessionId: string): (() => void) => {
  const name = transcriptLockName(context, sessionId)
  transcriptOwners.add(name)
  let release!: () => void
  const done = new Promise<void>(resolve => { release = resolve })
  void globalThis.navigator?.locks?.request(name, () => done).catch(() => undefined)
  return () => { transcriptOwners.delete(name); release() }
}

/**
 * Submits buffered call records.
 *
 * A permanent rejection drops the entry: the commonest is the server already
 * holding a record for that call, which means the work is done, not lost.
 */
export const drainTranscriptOutbox = async (deps: {
  send: (entry: PendingTranscript) => Promise<void>
}, context = readTeamContentContext(), finalEntry?: PendingTranscript): Promise<void> => {
  for (const entry of finalEntry ? [finalEntry] : readTranscripts(context)) {
    if (!isCurrentTeamContent(context)) return
    const name = transcriptLockName(context, entry.voiceSessionId)
    if (transcriptOwners.has(name)) continue
    const submit = async () => {
      if (!isCurrentTeamContent(context) || pendingUsageReports(context)
        .some(report => report.voiceSessionId === entry.voiceSessionId)) return
      const latest = finalEntry ?? readTranscripts(context).find(saved => saved.voiceSessionId === entry.voiceSessionId)
      if (!latest) return
      try {
        await deps.send(latest)
        if (!isCurrentTeamContent(context)) return
        clearTranscript(entry.voiceSessionId, context)
      } catch (error) {
        if (!isCurrentTeamContent(context)) return
        const { status, code } = (error ?? {}) as { status?: number; code?: string }
        if (code === 'VOICE_TRANSCRIPT_ALREADY_RECORDED' || (typeof status === 'number'
          && status >= 400 && status < 500 && ![408, 409, 429].includes(status))) {
          clearTranscript(entry.voiceSessionId, context)
        }
      }
    }
    if (globalThis.navigator?.locks) {
      await navigator.locks.request(name, { ifAvailable: !finalEntry }, async lock => { if (lock) await submit() })
    } else {
      await submit()
    }
  }
}
