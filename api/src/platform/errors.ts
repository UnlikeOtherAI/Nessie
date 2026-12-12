import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { Prisma } from '@prisma/client'
import { ZodError } from 'zod'

import { sendApiError } from './http.js'

export type ApiDomainErrorInput = {
  statusCode: number
  code: string
  message: string
  field?: string
  details?: unknown
}

/**
 * Typed domain error that maps directly to the canonical `ApiError` envelope.
 *
 * Services throw `ApiDomainError` (or domain subclasses) so routes do not have
 * to maintain duplicated `try/catch` + `send*Error` translation tables.
 */
export class ApiDomainError extends Error {
  readonly statusCode: number
  readonly code: string
  readonly field?: string
  readonly details?: unknown

  constructor(input: ApiDomainErrorInput) {
    super(input.message)
    this.name = 'ApiDomainError'
    this.statusCode = input.statusCode
    this.code = input.code
    this.field = input.field
    this.details = input.details
  }
}

const isClientFastifyError = (
  error: unknown,
): error is { statusCode: number; code?: string; message: string } =>
  typeof error === 'object'
  && error !== null
  && 'statusCode' in error
  && typeof (error as { statusCode: unknown }).statusCode === 'number'
  && (error as { statusCode: number }).statusCode >= 400
  && (error as { statusCode: number }).statusCode < 500

/**
 * Central error and 404 handler shared by the monolith and every standalone
 * section server. Guarantees every error response leaves the API in the
 * canonical `{ error: { code, message, field?, details? } }` shape.
 */
export const registerApiErrorHandler = (app: FastifyInstance): void => {
  app.setErrorHandler((error: unknown, request: FastifyRequest, reply: FastifyReply) => {
    if (error instanceof ApiDomainError) {
      sendApiError(
        reply,
        error.statusCode,
        error.code,
        error.message,
        error.field,
        error.details,
      )
      return
    }

    if (error instanceof ZodError) {
      sendApiError(
        reply,
        400,
        'VALIDATION_ERROR',
        error.issues[0]?.message ?? 'Invalid request payload',
        undefined,
        error.flatten(),
      )
      return
    }

    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2023') {
        sendApiError(reply, 400, 'VALIDATION_ERROR', 'A request parameter was malformed')
        return
      }
      if (error.code === 'P2025') {
        sendApiError(reply, 404, 'NOT_FOUND', 'The requested record does not exist')
        return
      }
    }

    if (isClientFastifyError(error)) {
      sendApiError(reply, error.statusCode, error.code ?? 'REQUEST_ERROR', error.message)
      return
    }

    // Never echo raw unhandled `error.message`: it can contain interpolated
    // request data. The full error stays in server logs for diagnosis.
    request.log.error({ err: error }, 'Unhandled error in request handler')
    sendApiError(reply, 500, 'INTERNAL_ERROR', 'An unexpected error occurred')
  })

  app.setNotFoundHandler((request, reply) => {
    sendApiError(
      reply,
      404,
      'NOT_FOUND',
      `Route ${request.method}:${request.url} not found`,
    )
  })
}
