import type { ApiResponse, PaginationMeta } from '@nessie/schemas'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { z, type ZodType } from 'zod'

/** Canonical UUID parameter primitive shared by every section route. */
export const UuidSchema = z.string().uuid()

/** Canonical success envelope (`{ data, meta? }`). */
export const createApiResponse = <T>(
  data: T,
  meta?: PaginationMeta,
): ApiResponse<T> => (meta ? { data, meta } : { data })

/** Send a 200 OK canonical envelope response. */
export const sendSuccess = <T>(
  reply: FastifyReply,
  data: T,
  meta?: PaginationMeta,
) => reply.code(200).send(createApiResponse(data, meta))

/** Send a 201 Created canonical envelope response. */
export const sendCreated = <T>(reply: FastifyReply, data: T) =>
  reply.code(201).send(createApiResponse(data))

/** Send a 204 No Content response (canonical for side-effect-only deletes/cancels). */
export const sendNoContent = (reply: FastifyReply) =>
  reply.code(204).send()

/** Canonical acknowledgement payload for state-transition commands without an entity return. */
export const ApiAckSchema = z.object({ ok: z.literal(true) })
export type ApiAck = z.infer<typeof ApiAckSchema>

/** Send a 200 OK canonical `{ data: { ok: true } }` acknowledgement. */
export const sendAck = (reply: FastifyReply) =>
  reply.code(200).send(createApiResponse<ApiAck>({ ok: true }))

/** Send a canonical `{ error: { code, message, field?, details? } }` response. */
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

/** Validate one wire payload (body, query, or params) with Zod, answering 400 on failure. */
export const parseInput = <T>(
  schema: ZodType<T>,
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

type RequestSchemas<TParams, TQuery, TBody> = {
  params?: ZodType<TParams>
  query?: ZodType<TQuery>
  body?: ZodType<TBody>
}

type ParsedRequest<TParams, TQuery, TBody> = {
  params: TParams
  query: TQuery
  body: TBody
}

/**
 * Validate `params`, `query`, and `body` in one call so route handlers never
 * fall back to raw `request.params as ...` or `request.query as ...` casts.
 */
export const parseRequest = <TParams = undefined, TQuery = undefined, TBody = undefined>(
  schemas: RequestSchemas<TParams, TQuery, TBody>,
  request: FastifyRequest,
  reply: FastifyReply,
): ParsedRequest<TParams, TQuery, TBody> | null => {
  const params = schemas.params
    ? parseInput(schemas.params, request.params, reply, 'params')
    : (undefined as TParams)
  if (schemas.params && params === null) return null

  const query = schemas.query
    ? parseInput(schemas.query, request.query, reply, 'query')
    : (undefined as TQuery)
  if (schemas.query && query === null) return null

  const body = schemas.body
    ? parseInput(schemas.body, request.body, reply, 'body')
    : (undefined as TBody)
  if (schemas.body && body === null) return null

  return { params: params as TParams, query: query as TQuery, body: body as TBody }
}
