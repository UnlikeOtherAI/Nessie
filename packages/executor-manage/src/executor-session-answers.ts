import {
  AT_REST_SECRET_PURPOSE, openSecret, sealSecret, toEncryptionKeyRing, type EncryptionKeyRingInput,
} from '@nessie/runtime'
import type {
  ExecutorSessionAnswer, ExecutorSessionConversation, ExecutorSessionRequest,
} from '@nessie/schemas'

import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'

/**
 * Answering a coding session's request (docs/executor-protocol/live-sessions.md
 * → "Answers"). A person answers what the computer last said is pending; an
 * answer lives ten minutes, long enough to read a diff before approving it,
 * where typed input lives one.
 */
export const SESSION_ANSWER_TTL_MS = 10 * 60_000

const invalid = (message: string) => new ExecutorError(EXECUTOR_ERROR_CODES.SESSION_ANSWER_INVALID, message)

const APPROVALS = new Set(['command', 'file_change', 'permission'])

/**
 * The request the answer is for, as the latest stored conversation names it,
 * checked against what it asked: an approval takes a decision it offers, a
 * question takes an answer to each of its questions, a secret takes a value.
 */
export const requireAnswerableRequest = (
  conversation: ExecutorSessionConversation, answer: ExecutorSessionAnswer,
): ExecutorSessionRequest => {
  const request = conversation.requests?.find((candidate) => candidate.id === answer.requestId)
  if (!request || request.status !== 'pending') {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.SESSION_REQUEST_NOT_PENDING,
      'This request is no longer waiting for an answer.')
  }
  if (!request.answerable) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.SESSION_REQUEST_NOT_ANSWERABLE,
      'This request belongs to the app the session runs in and can only be answered there.')
  }
  if (APPROVALS.has(request.kind)) {
    if (!answer.decision) throw invalid('This request takes a decision.')
    if (request.decisions && !request.decisions.includes(answer.decision)) {
      throw invalid('This request does not offer that decision.')
    }
    return request
  }
  if (request.kind === 'question') {
    if (!answer.answers) throw invalid('This request takes an answer to each question.')
    const questions = request.questions ?? []
    const answered = new Map(answer.answers.map((entry) => [entry.questionId, entry.values]))
    if (answered.size !== answer.answers.length || answered.size !== questions.length) {
      throw invalid('Answer each question once.')
    }
    for (const question of questions) {
      const values = answered.get(question.id)
      if (!values) throw invalid('Answer each question once.')
      if (!question.multiSelect && values.length > 1) throw invalid('This question takes one answer.')
      const labels = new Set(question.options.map((option) => option.label))
      if (!question.allowCustomAnswer && values.some((value) => !labels.has(value))) {
        throw invalid('This question takes one of its options.')
      }
    }
    return request
  }
  if (!answer.secret) throw invalid('This request takes a secret.')
  return request
}

/**
 * Seal a secret answer's value apart from the action payload, under its own
 * purpose; only the hand-over to the executor opens it again.
 */
export const sealSessionAnswerSecret = (
  encryption: EncryptionKeyRingInput, value: string,
): { secretKeyVersion: string; sealedSecret: Uint8Array<ArrayBuffer> } => ({
  secretKeyVersion: toEncryptionKeyRing(encryption).activeVersion,
  sealedSecret: Uint8Array.from(Buffer.from(
    sealSecret(encryption, value, AT_REST_SECRET_PURPOSE.executorSessionAnswer), 'utf8',
  )),
})

export const openSessionAnswerSecret = (encryption: EncryptionKeyRingInput, sealed: Uint8Array): string =>
  openSecret(encryption, Buffer.from(sealed).toString('utf8'), AT_REST_SECRET_PURPOSE.executorSessionAnswer)

/** The answer as it is stored and fingerprinted: never the secret, which travels sealed. */
export const answerWithoutSecret = (answer: ExecutorSessionAnswer): Omit<ExecutorSessionAnswer, 'secret'> =>
  Object.fromEntries(Object.entries(answer).filter(([key]) => key !== 'secret')) as Omit<ExecutorSessionAnswer, 'secret'>
