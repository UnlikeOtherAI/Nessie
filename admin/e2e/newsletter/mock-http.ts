import type { ContactFormErrorCode, NewsletterErrorCode } from '@nessie/schemas'

/**
 * The few pieces every mocked route shares: a request as a route sees it, a
 * refusal as the API words one, and the check that makes a wrongly shaped
 * request fail the suite instead of passing quietly.
 */

export type MockRequest = { body: unknown; params: string[]; query: URLSearchParams }
export type MockRoute = { handle: (request: MockRequest) => unknown; method: string; pattern: RegExp }

export const route = (method: string, pattern: RegExp, handle: MockRoute['handle']): MockRoute => ({ handle, method, pattern })

/** The codes the newsletter routes answer with beside their own: the CRM's, met while the audience is read. */
type OtherCode = 'CRM_UNAVAILABLE' | 'FORBIDDEN' | 'NOT_FOUND' | 'VALIDATION_ERROR'

/** A route's "no", with the code the admin maps to its own sentence, and the details the server adds to some. */
export class Refusal extends Error {
  constructor(
    readonly status: number,
    readonly code: ContactFormErrorCode | NewsletterErrorCode | OtherCode,
    readonly details?: Record<string, unknown>,
  ) {
    super(code)
  }
}

/**
 * Something the admin did that the real API would not accept. It is thrown
 * outside the request, where the browser reports it as a page error — which
 * is what the suite fails on — because a screen may well swallow the 400.
 */
export const problem = (text: string): void => {
  window.setTimeout(() => { throw new Error(`Newsletter mock API: ${text}`) })
}

type Parser<Output> = {
  safeParse: (value: unknown) => { data: Output; success: true } | { error: { message: string }; success: false }
}

/** The request's body or query, read with the contract's own schema. */
export const parse = <Output>(schema: Parser<Output>, value: unknown, what: string): Output => {
  const result = schema.safeParse(value)
  if (result.success) return result.data
  problem(`${what} does not match the contract: ${result.error.message}`)
  throw new Refusal(400, 'VALIDATION_ERROR')
}

export const json = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(status < 400 ? { data } : { error: data }), {
    headers: { 'content-type': 'application/json' }, status,
  })

/** What a create answers: the new row, as 201. */
export const created = (data: unknown): Response => json(data, 201)

/** What a delete answers: nothing, as 204. */
export const deleted = (): Response => new Response(null, { status: 204 })
