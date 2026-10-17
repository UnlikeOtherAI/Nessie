import type { ApiResponse, PaginationMeta } from '@nessie/schemas'
import type { FastifyReply } from 'fastify'
import type { ZodError, ZodType, ZodTypeDef } from 'zod'

export const createApiResponse = <T>(
  data: T,
  meta?: PaginationMeta,
): ApiResponse<T> => (meta ? { data, meta } : { data })

/** A server-produced value failed the runtime contract promised to the caller. */
export class ApiResponseContractError extends Error {
  constructor(readonly validationError: ZodError) {
    super('API response failed its runtime contract')
    this.name = 'ApiResponseContractError'
  }
}

/** Parse a response DTO without allowing its ZodError to masquerade as bad input. */
export const parseApiResponse = <T>(
  schema: ZodType<T, ZodTypeDef, unknown>,
  value: unknown,
): T => {
  const parsed = schema.safeParse(value)
  if (parsed.success) return parsed.data
  throw new ApiResponseContractError(parsed.error)
}

export const sendApiError = (
  reply: FastifyReply,
  statusCode: number,
  code: string,
  message: string,
  field?: string,
  details?: unknown,
) =>
  reply.code(statusCode).send({
    error: {
      code,
      message,
      field,
      details,
    },
  })

export const parseInput = <T>(
  schema: ZodType<T, ZodTypeDef, unknown>,
  payload: unknown,
  reply: FastifyReply,
  field = 'body',
): T | null => {
  const parsed = schema.safeParse(payload)
  if (parsed.success) {
    return parsed.data
  }

  sendApiError(
    reply,
    400,
    'VALIDATION_ERROR',
    parsed.error.issues[0]?.message ?? 'Invalid request payload',
    field,
    parsed.error.flatten(),
  )

  return null
}

/** Invalid server output is a server fault, never a caller-input refusal. */
export const parseOutput = <T>(schema: ZodType<T, ZodTypeDef, unknown>, payload: unknown): T => {
  const parsed = schema.safeParse(payload)
  if (!parsed.success) throw new Error('Invalid server response', { cause: parsed.error })
  return parsed.data
}
