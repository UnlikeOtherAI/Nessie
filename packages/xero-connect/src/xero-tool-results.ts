import type { XeroOutcome, XeroSession } from './xero-client.js'

/**
 * What a Xero tool hands back, and what it is given. Outputs are compact JSON
 * a model can act on — ids, numbers, statuses, per-item errors — or one
 * sentence saying what went wrong and what to do.
 */

export type XeroToolResult = { success: boolean; output: string }

/** A stored file, loaded for an upload. Its bytes go to Xero and nowhere else. */
export type XeroAttachmentFile = { bytes: Uint8Array; fileName: string; mime: string }

export type XeroAttachmentLoad =
  | { kind: 'file'; file: XeroAttachmentFile }
  /**
   * `not_found` covers a file that does not exist and one the person the run
   * acts for may not read: the same answer, so it is no oracle.
   */
  | { kind: 'refused'; reason: 'not_found' | 'too_large' | 'unreadable'; sizeBytes?: number }

/**
 * Loads one stored file by id for the person the run acts for. The worker
 * supplies it; the connector never reads storage itself. `maxBytes` lets the
 * loader refuse an oversized file before reading it.
 */
export type XeroAttachmentLoader = (attachmentId: string, limits: { maxBytes: number }) => Promise<XeroAttachmentLoad>

export type XeroToolContext = {
  session: XeroSession
  loadAttachment?: XeroAttachmentLoader
}

export const failure = (output: string): XeroToolResult => ({ success: false, output })

/** A result with the organisation's remaining calls, when Xero has said, so the model can pace itself. */
export const respond = (session: XeroSession, data: Record<string, unknown>, success = true): XeroToolResult => {
  const { minuteRemaining, dayRemaining } = session.limits
  const callsLeft = minuteRemaining === null && dayRemaining === null
    ? {}
    : { xeroCallsLeft: { thisMinute: minuteRemaining, today: dayRemaining } }
  return { success, output: JSON.stringify({ ...data, ...callsLeft }) }
}

/** A throttled or failed call, said in one sentence with when to retry. */
export const outcomeFailure = (outcome: Exclude<XeroOutcome, { kind: 'ok' }>): XeroToolResult => {
  if (outcome.kind === 'failed') return failure(outcome.message)
  if (outcome.limit === 'day') {
    return failure('Xero\'s daily call limit for this organisation is used up. Try again tomorrow.')
  }
  const wait = outcome.retryAfterSeconds === null ? 'a minute' : `${outcome.retryAfterSeconds} seconds`
  const limit = outcome.limit ? ` (${outcome.limit} limit)` : ''
  return failure(`Xero is limiting calls for this organisation${limit}. Try again in ${wait}.`)
}
