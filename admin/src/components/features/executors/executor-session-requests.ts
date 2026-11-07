import type {
  ExecutorSessionAnswer, ExecutorSessionDecision, ExecutorSessionQuestion, ExecutorSessionRequest,
} from '@nessie/schemas'

/**
 * How a coding session's requests are read on its page: which are waiting,
 * which have settled, what a settled one says happened, and what an answer to
 * a question carries. Rendering-free, so the rules are tested on their own
 * (`admin/test/dev-session-requests.test.ts`).
 */

export const APPROVAL_KINDS: ReadonlySet<ExecutorSessionRequest['kind']> = new Set(['command', 'file_change', 'permission'])

const byOpened = (left: ExecutorSessionRequest, right: ExecutorSessionRequest) =>
  left.openedAt.localeCompare(right.openedAt)

/**
 * Settled requests above, oldest first, and the waiting ones last — directly
 * above the composer, where the person's answer goes.
 */
export const orderSessionRequests = (requests: readonly ExecutorSessionRequest[]) => ({
  pending: requests.filter((request) => request.status === 'pending').sort(byOpened),
  settled: requests.filter((request) => request.status !== 'pending').sort(byOpened),
})

/** Answerable here, now, by the person reading: waiting, and not held by another client. */
export const canAnswerHere = (request: ExecutorSessionRequest) => request.status === 'pending' && request.answerable

/**
 * The buttons an approval offers, in the provider's own order. A provider that
 * did not say gets the two every one of them accepts.
 */
export const approvalDecisions = (request: ExecutorSessionRequest): readonly ExecutorSessionDecision[] =>
  request.decisions?.length ? request.decisions : ['accept', 'decline']

/**
 * The approval a message typed while it waits declines, as the agent's next
 * instruction: the oldest one Nessie can answer that accepts a decline.
 */
export const approvalDeclinedByMessage = (
  requests: readonly ExecutorSessionRequest[],
): ExecutorSessionRequest | null => orderSessionRequests(requests).pending.find((request) => (
  APPROVAL_KINDS.has(request.kind) && request.answerable && approvalDecisions(request).includes('decline')
)) ?? null

/**
 * What the person answered on this page, remembered so the settled card can
 * say it. An answer Nessie refused is remembered as refused: its card keeps
 * its place, but says what really happened to the request.
 */
export type LocalAnswer =
  | { decision: ExecutorSessionDecision } | { kind: 'answers' } | { kind: 'secret' } | { kind: 'refused' }

/** This page answered the request, and Nessie did not refuse the answer. */
export const answeredHere = (local: LocalAnswer | undefined): boolean =>
  local !== undefined && !('kind' in local && local.kind === 'refused')

/** The translation key (under `dev:request.settled`) for what happened to a settled request. */
const SETTLED_DECISION = {
  accept: 'approved', accept_for_session: 'approvedForSession', cancel: 'declinedAndStopped', decline: 'declined',
} as const

export const settledOutcomeKey = (request: ExecutorSessionRequest, local?: LocalAnswer): string => {
  if (request.status === 'cancelled') return request.reason === 'turn_interrupted' ? 'interrupted' : 'cancelled'
  if (request.status === 'expired') {
    if (request.reason === 'provider_exited') return 'providerExited'
    if (request.reason === 'executor_restarted') return 'computerRestarted'
    return 'expired'
  }
  if (request.reason === 'answered_elsewhere') return 'answeredElsewhere'
  if (local && 'decision' in local) return local.decision
  // Read back after a reload, or answered by somebody else: said without "you".
  if (request.decision) return SETTLED_DECISION[request.decision]
  if (request.kind === 'secret') return request.destination ? 'secretSaved' : 'secretSent'
  return 'answered'
}

/** One question's draft: the chosen options by position, and the person's own words. */
export type QuestionDraft = { chosen: number[]; own: string }

export const EMPTY_DRAFT: QuestionDraft = { chosen: [], own: '' }

/** What one question's draft answers with: chosen option labels, then the person's own words. */
export const draftValues = (question: ExecutorSessionQuestion, draft: QuestionDraft = EMPTY_DRAFT): string[] => {
  const own = draft.own.trim()
  if (question.secret) return own ? [draft.own] : []
  const labels = draft.chosen.flatMap((index) => question.options[index]?.label ?? [])
  return [...labels, ...(own && (question.allowCustomAnswer || !question.options.length) ? [own] : [])]
}

export const questionAnswered = (question: ExecutorSessionQuestion, draft?: QuestionDraft) =>
  draftValues(question, draft).length > 0

/** The whole answer to a question request: every question, in its order, with what was chosen. */
export const questionAnswer = (
  request: ExecutorSessionRequest, drafts: Readonly<Record<string, QuestionDraft>>,
): ExecutorSessionAnswer => ({
  answers: (request.questions ?? []).map((question) => ({
    questionId: question.id, values: draftValues(question, drafts[question.id]),
  })),
  requestId: request.id,
})

/**
 * What the server's refusal of an answer means for the person, as a key under
 * `dev:request.refusal`: the request ended or is held by its own client (the
 * card shows which once the session is read again), another answer is on its
 * way, the answer does not fit, or the computer is not answering. Any other
 * code reads as a plain refusal.
 */
const ANSWER_REFUSALS: Readonly<Record<string, string>> = {
  EXECUTOR_SESSION_ANSWER_INVALID: 'invalid',
  EXECUTOR_SESSION_REQUEST_ALREADY_ANSWERED: 'alreadyAnswered',
  EXECUTOR_SESSION_REQUEST_NOT_ANSWERABLE: 'notAnswerable',
  EXECUTOR_SESSION_REQUEST_NOT_PENDING: 'notPending',
  EXECUTOR_STATE_TRANSITION_INVALID: 'unavailable',
}

export const answerRefusalKey = (code: string): string => ANSWER_REFUSALS[code] ?? 'other'
