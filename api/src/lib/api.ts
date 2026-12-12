import type { ApiResponse, PaginationMeta } from '@nessie/schemas'
import type { FastifyReply } from 'fastify'
import type { ZodType, ZodTypeDef } from 'zod'

export const createApiResponse = <T>(
  data: T,
  meta?: PaginationMeta,
): ApiResponse<T> => (meta ? { data, meta } : { data })

export const acknowledge = () => createApiResponse({ ok: true as const })

/** Keep cursors beside data even when the service returns one composite view. */
export function createApiPage<T extends { meta: PaginationMeta }>(view: T) {
  const { meta, ...data } = view
  return createApiResponse(data, meta)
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
