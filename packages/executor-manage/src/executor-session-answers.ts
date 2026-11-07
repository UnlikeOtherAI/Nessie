import {
  AT_REST_SECRET_PURPOSE, openSecret, sealSecret, toEncryptionKeyRing, type EncryptionKeyRingInput,
} from '@nessie/runtime'
import {
  ExecutorSessionAnswerSchema, executorSessionAnswerProblem,
  type ExecutorSessionAnswer, type ExecutorSessionAnswerProblem, type ExecutorSessionConversation,
  type ExecutorSessionRequest,
} from '@nessie/schemas'

import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'

/**
 * Answering a coding session's request (docs/executor-protocol/live-sessions.md
 * → "Answers"). A person answers what the computer last said is pending; an
 * answer lives ten minutes, long enough to read a diff before approving it,
 * where typed input lives one.
 */
export const SESSION_ANSWER_TTL_MS = 10 * 60_000

const REFUSALS: Record<ExecutorSessionAnswerProblem, () => ExecutorError> = {
  request_not_pending: () => new ExecutorError(EXECUTOR_ERROR_CODES.SESSION_REQUEST_NOT_PENDING,
    'This request is no longer waiting for an answer.'),
  request_not_answerable: () => new ExecutorError(EXECUTOR_ERROR_CODES.SESSION_REQUEST_NOT_ANSWERABLE,
    'This request belongs to the app the session runs in and can only be answered there.'),
  answer_shape_mismatch: () => new ExecutorError(EXECUTOR_ERROR_CODES.SESSION_ANSWER_INVALID,
    'This answer does not fit what was asked.'),
}

/**
 * The request the answer is for, as the latest stored conversation names it,
 * checked by the protocol's one answer rule (`executorSessionAnswerProblem`) —
 * the rule the executor applies again when the answer arrives. A decision the
 * request offers settles any kind, so a question or a secret can be turned
 * down as well as answered.
 */
export const requireAnswerableRequest = (
  conversation: ExecutorSessionConversation, answer: ExecutorSessionAnswer,
): ExecutorSessionRequest => {
  const request = conversation.requests?.find((candidate) => candidate.id === answer.requestId)
  const problem = executorSessionAnswerProblem(request, {
    decision: answer.decision, answers: answer.answers, secret: answer.secret !== undefined,
  })
  if (problem || !request) throw REFUSALS[problem ?? 'request_not_pending']()
  return request
}

/**
 * What of an answer is sealed apart from its payload: a secret request's
 * value, and every answer to a question that asks for anything masked — the
 * whole `answers` list then, so the order the person gave them in survives.
 */
const SealedAnswerSchema = ExecutorSessionAnswerSchema.innerType().pick({ secret: true, answers: true }).strict()
type SealedAnswer = Pick<ExecutorSessionAnswer, 'secret' | 'answers'>

/**
 * Split an answer into what is stored with the action and what is sealed.
 * Nothing secret is left in `stored`, so it alone enters the payload
 * ciphertext; `sealed` is null when there is nothing to seal.
 */
export const splitSessionAnswer = (
  request: ExecutorSessionRequest, answer: ExecutorSessionAnswer,
): { stored: ExecutorSessionAnswer; sealed: SealedAnswer | null } => {
  const masked = request.kind === 'question' && answer.answers !== undefined
    && (request.questions ?? []).some((question) => question.secret)
  const sealed: SealedAnswer = {
    ...(answer.secret === undefined ? {} : { secret: answer.secret }),
    ...(masked ? { answers: answer.answers } : {}),
  }
  const stored = Object.fromEntries(Object.entries(answer)
    .filter(([key]) => key !== 'secret' && !(masked && key === 'answers'))) as ExecutorSessionAnswer
  return { stored, sealed: Object.keys(sealed).length ? sealed : null }
}

/**
 * Seal what `splitSessionAnswer` set apart under its own purpose; only the
 * hand-over to the executor opens it again.
 */
export const sealSessionAnswer = (
  encryption: EncryptionKeyRingInput, sealed: SealedAnswer,
): { secretKeyVersion: string; sealedSecret: Uint8Array<ArrayBuffer> } => ({
  secretKeyVersion: toEncryptionKeyRing(encryption).activeVersion,
  sealedSecret: Uint8Array.from(Buffer.from(
    sealSecret(encryption, JSON.stringify(sealed), AT_REST_SECRET_PURPOSE.executorSessionAnswer), 'utf8',
  )),
})

/** The stored answer with its sealed part put back, for the one hand-over to the executor. */
export const openSessionAnswer = (
  encryption: EncryptionKeyRingInput, stored: Record<string, unknown>, sealedSecret: Uint8Array,
): Record<string, unknown> => ({
  ...stored,
  ...SealedAnswerSchema.parse(JSON.parse(openSecret(encryption, Buffer.from(sealedSecret).toString('utf8'),
    AT_REST_SECRET_PURPOSE.executorSessionAnswer))),
})
