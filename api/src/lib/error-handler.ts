import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify'
import { Prisma } from '@prisma/client'
import { ZodError } from 'zod'
import { AgentAccessUnavailableError } from '@nessie/runtime'

import { personDisplayFailureOf } from './person-display-errors.js'
import { ApiReadRefusal, createApiFailure, sendApiError, type ApiFailure } from './api.js'
import { InvitationAlertDisplayError } from '../services/invitation-alert-display.js'
import { redactRequestLogUrl } from './request-log-url.js'
import { UoaSessionAdmissionError } from '../services/uoa-session-admission.js'

/**
 * Fastify's own errors (unsupported content-type, request/body too large, a
 * malformed JSON body caught by our content-type parser) carry a numeric
 * `statusCode` in the 4xx range and a code in Fastify's error catalogue. They are the caller's
 * mistake, so the message is safe to forward — unlike an unclassified 5xx,
 * where the underlying error can contain request data we must not echo back.
 * Arbitrary status/code properties do not establish a known protocol failure.
 */
const isClientFastifyError = (
  error: unknown,
): error is { statusCode: number; code?: string; message: string } =>
  typeof error === 'object'
  && error !== null
  && 'statusCode' in error
  && typeof (error as { statusCode: unknown }).statusCode === 'number'
  && (error as { statusCode: number }).statusCode >= 400
  && (error as { statusCode: number }).statusCode < 500
  && 'code' in error
  && typeof error.code === 'string'
  && Object.hasOwn(Fastify.errorCodes, error.code)

/**
 * Backstop behind the ~50 domain-specific `send*Error` mappers used across
 * routes (`agent-route-errors.ts`, `executor-route-errors.ts`, …): those
 * still run first and `return` before an error reaches here. This handler
 * only catches what nothing recognized — an unguarded `.parse()`, a rejected
 * promise, a genuine bug — and guarantees every response leaving the API
 * uses the one canonical `{ error: { code, message, field?, details? } }`
 * envelope from `sendApiError`, never Fastify's own default shape.
 */
export const apiFailureOf = (error: unknown): ApiFailure | null => {
  if (error instanceof ApiReadRefusal) return error.failure
  if ((error instanceof Prisma.PrismaClientKnownRequestError
    || error instanceof Prisma.PrismaClientUnknownRequestError)
    && error.message.includes('PROJECT_ARCHIVED')) {
    return createApiFailure(409, 'PROJECT_ARCHIVED', 'This project is archived and read-only. Restore it before making changes.')
  }
  const personFailure = personDisplayFailureOf(error)
  if (personFailure) return personFailure
  if (error instanceof UoaSessionAdmissionError) {
    return createApiFailure(error.reason === 'unavailable' ? 503 : 401,
      error.reason === 'unavailable' ? 'UOA_AUTHORIZATION_UNAVAILABLE' : 'REFRESH_REAUTH_REQUIRED', error.message)
  }
  // An agent read whose live UOA check could not complete: retry, never
  // "not found" — a 404 tells the client the agent is gone.
  if (error instanceof AgentAccessUnavailableError) {
    return createApiFailure(503, 'UOA_AUTHORIZATION_UNAVAILABLE', 'UnlikeOtherAI could not verify your access. Please retry.')
  }
  if (error instanceof InvitationAlertDisplayError) {
    return createApiFailure(error.statusCode,
      error.statusCode === 403 ? 'UOA_DIRECTORY_ACCESS_REVOKED' : 'UOA_DIRECTORY_UNAVAILABLE', error.message)
  }
  if (error instanceof ZodError) {
    return createApiFailure(400,
      'VALIDATION_ERROR',
      error.issues[0]?.message ?? 'Invalid request payload',
      undefined,
      error.flatten(),
    )
  }

  // Path and query params reach Prisma unvalidated in most route files
  // (`request.params as { … }` casts), so a caller-typed id lands on a
  // `@db.Uuid` column raw and Postgres rejects the cast: Prisma rethrows
  // that as P2023. That is a client typo, not a server fault — the same
  // trap `gmail-drafts.ts` used to guard per-route — so it answers 400.
  //
  // P2025 ("record not found": `update`/`delete`/`*OrThrow` on a missing
  // row) is the same class from the caller's side: the record they named
  // does not exist, which is what 404 means. Mapping it here could mask a
  // genuine server bug — an update aimed at a row the server itself should
  // have guaranteed would also read as 404. That is accepted deliberately:
  // routes whose missing row would be an internal inconsistency keep their
  // own domain mappers, which run first and never reach this backstop, and
  // a 404 for a stale caller-held id is correct far more often than a
  // server-computed id goes missing.
  //
  // Neither branch echoes `error.message`: Prisma interpolates the rejected
  // value and the model name into it — the same leak the 500 branch below
  // refuses. Fixed wording only, and no log line: a malformed id is a
  // client event, not an operator one.
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002' && error.meta?.modelName === 'Agent') {
      return createApiFailure(409, 'AGENT_NAME_CONFLICT', 'An agent name or identifier is already reserved in this team.')
    }
    if (error.code === 'P2023') {
      return createApiFailure(400, 'VALIDATION_ERROR', 'A request parameter was malformed')
    }
    if (error.code === 'P2025') {
      return createApiFailure(404, 'NOT_FOUND', 'The requested record does not exist')
    }
  }

  if (isClientFastifyError(error)) {
    return createApiFailure(error.statusCode, error.code ?? 'REQUEST_ERROR', error.message)
  }

  return null
}

/** Unknown faults keep the global log path and its fixed, non-disclosing 500. */
export const unexpectedApiFailure = (request: FastifyRequest, error: unknown): ApiFailure => {
  request.log.error({ err: error }, 'Unhandled error in request handler')
  return createApiFailure(500, 'INTERNAL_ERROR', 'An unexpected error occurred')
}

export const registerApiErrorHandler = (app: FastifyInstance): void => {
  app.setErrorHandler((error: unknown, request: FastifyRequest, reply: FastifyReply) => {
    const failure = apiFailureOf(error) ?? unexpectedApiFailure(request, error)
    sendApiError(reply, failure.status, failure.code, failure.message, failure.field, failure.details)
  })
  app.setNotFoundHandler((request, reply) => {
    sendApiError(
      reply,
      404,
      'NOT_FOUND',
      `Route ${request.method}:${redactRequestLogUrl(request.url)} not found`,
    )
  })
}
