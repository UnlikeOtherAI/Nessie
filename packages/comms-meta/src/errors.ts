import { integerOf, isRecord } from './json.js'

/**
 * How a Graph call ended, classified by Meta's error numbers and never by its
 * message text (docs/plans/2026-09-28-comms/meta-channels.md §3). Only
 * `DELIVERY_UNKNOWN` leaves the outcome open; everything else is a definite
 * refusal, and nothing here is ever retried automatically.
 */
export type MetaErrorCode =
  | 'NEEDS_REAUTHORIZATION'
  | 'WINDOW_CLOSED'
  | 'RECIPIENT_UNAVAILABLE'
  | 'RATE_LIMITED'
  | 'PROVIDER_REJECTED'
  | 'DELIVERY_UNKNOWN'

/**
 * One fixed sentence per code. Meta's own message is never used: it is
 * provider text, it can change, and it can quote the request back.
 */
const MESSAGES: Record<MetaErrorCode, string> = {
  NEEDS_REAUTHORIZATION: 'Facebook no longer accepts this access; the account must be reconnected.',
  WINDOW_CLOSED: "Meta's reply window for this conversation has closed.",
  RECIPIENT_UNAVAILABLE: 'This person cannot receive messages from the account right now.',
  RATE_LIMITED: 'Meta is limiting requests from this app for now.',
  PROVIDER_REJECTED: 'Meta refused the request.',
  DELIVERY_UNKNOWN: 'Meta did not confirm the request, so its outcome is unknown.',
}

const WINDOW_SUBCODE = 2018278
const RECIPIENT_SUBCODE = 1545041
const RATE_LIMIT_CODES = new Set([4, 17, 32, 613, 80006])
const UNKNOWN_OUTCOME_CODES = new Set([1, 2])

export class MetaGraphError extends Error {
  readonly code: MetaErrorCode
  /** True only for `DELIVERY_UNKNOWN`: the request may have taken effect. */
  readonly uncertain: boolean
  /** Numbers only — safe to log, and what the live pilot re-checks. */
  readonly httpStatus: number | null
  readonly graphCode: number | null
  readonly graphSubcode: number | null

  constructor(input: {
    code: MetaErrorCode
    httpStatus?: number | null
    graphCode?: number | null
    graphSubcode?: number | null
  }) {
    super(MESSAGES[input.code])
    this.name = 'MetaGraphError'
    this.code = input.code
    this.uncertain = input.code === 'DELIVERY_UNKNOWN'
    this.httpStatus = input.httpStatus ?? null
    this.graphCode = input.graphCode ?? null
    this.graphSubcode = input.graphSubcode ?? null
  }
}

/** The Graph error object of a body, when it is one: `{ error: { code, error_subcode } }`. */
export const graphErrorOf = (body: unknown): { code: number; subcode: number | null } | null => {
  if (!isRecord(body) || !isRecord(body.error)) return null
  const code = integerOf(body.error.code)
  return code === null ? null : { code, subcode: integerOf(body.error.error_subcode) }
}

const codeFor = (
  httpStatus: number,
  error: { code: number; subcode: number | null } | null,
): MetaErrorCode => {
  if (httpStatus === 401) return 'NEEDS_REAUTHORIZATION'
  if (httpStatus >= 500 || !error) return 'DELIVERY_UNKNOWN'
  if (error.code === 10 && error.subcode === WINDOW_SUBCODE) return 'WINDOW_CLOSED'
  if (error.code === 551 || error.subcode === RECIPIENT_SUBCODE) return 'RECIPIENT_UNAVAILABLE'
  if (RATE_LIMIT_CODES.has(error.code)) return 'RATE_LIMITED'
  if (error.code === 190 || error.code === 10 || (error.code >= 200 && error.code <= 299)) {
    return 'NEEDS_REAUTHORIZATION'
  }
  if (UNKNOWN_OUTCOME_CODES.has(error.code)) return 'DELIVERY_UNKNOWN'
  if (httpStatus >= 400) return 'PROVIDER_REJECTED'
  // A Graph error on a status that is neither a refusal nor a failure (a 2xx
  // or 3xx) says nothing definite about whether the request took effect.
  return 'DELIVERY_UNKNOWN'
}

/**
 * The error a Graph answer means. `body` is the parsed JSON, or `undefined`
 * when the body was not JSON — which leaves the outcome unknown unless the
 * status alone (401, 5xx) decides it.
 */
export const classifyMetaResponse = (httpStatus: number, body: unknown): MetaGraphError => {
  const error = graphErrorOf(body)
  return new MetaGraphError({
    code: codeFor(httpStatus, error),
    httpStatus,
    graphCode: error?.code ?? null,
    graphSubcode: error?.subcode ?? null,
  })
}
