import { deepCrmArgumentsSha256 } from '@nessie/runtime'
import { createRemoteJWKSet, customFetch, errors, jwtVerify, type JWTVerifyGetKey } from 'jose'
import { z } from 'zod'

import type { ProductRegistration } from './registry.js'

/** Clocks of two servers differ by a little. Neither proof may live longer because of it. */
const CLOCK_TOLERANCE_SECONDS = 30
const MAX_DELEGATION_SECONDS = 300
const MAX_CONTEXT_SECONDS = 120

export type SigningKeysFetch = (url: string, init: RequestInit) => Promise<Response>

/** The proofs could not be checked at all, which says nothing about whether they are good. */
export class SigningKeysUnavailableError extends Error {
  constructor() {
    super('Signing keys are unavailable')
    this.name = 'SigningKeysUnavailableError'
  }
}

export class ProductProofError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message)
    this.name = 'ProductProofError'
  }
}

/** One key set, cached and refreshed by `jose` for as long as its owner keeps it. */
export const signingKeys = (url: string, fetchKeys: SigningKeysFetch): JWTVerifyGetKey =>
  createRemoteJWKSet(new URL(url), {
    [customFetch]: async (target, init) => {
      const response = await fetchKeys(target, init as RequestInit).catch(() => null)
      if (!response?.ok) throw new SigningKeysUnavailableError()
      return response
    },
  })

// jose reports an unreadable key set with these; every other error is about the token.
const KEY_SET_FAILURES = new Set(['ERR_JWKS_TIMEOUT', 'ERR_JWKS_INVALID', 'ERR_JOSE_GENERIC'])

const seconds = z.number().int()
const DelegationSchema = z.object({
  aud: z.string(),
  sub: z.string().min(1),
  jti: z.string().min(1),
  iat: seconds,
  exp: seconds,
  tv: z.number().int().nonnegative(),
  source_domain: z.string(),
  product: z.string(),
  scope: z.string(),
  org: z.object({ org_id: z.string().min(1) }).passthrough(),
  active: z.object({ orgId: z.string().min(1), teamId: z.string().min(1) }).passthrough(),
}).passthrough()

const ContextSchema = z.object({
  aud: z.string(),
  sub: z.string().min(1),
  actor: z.literal('human'),
  delegation_jti: z.string().min(1),
  tool: z.string().min(1),
  args_sha256: z.string().regex(/^[a-f0-9]{64}$/iu),
  requestId: z.string().min(1).max(200),
  jti: z.string().min(1),
  iat: seconds,
  exp: seconds,
  // A person's own click names no agent and no run.
  agentId: z.undefined(),
  runId: z.undefined(),
  toolCallId: z.undefined(),
}).passthrough()

const CallSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.number()]),
  method: z.literal('tools/call'),
  params: z.object({ name: z.string().min(1), arguments: z.record(z.unknown()).default({}) }).passthrough(),
}).passthrough()

const verified = async <T extends { iat: number; exp: number }>(
  token: string,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  options: { audience: string; issuer: string; keys: JWTVerifyGetKey; maxSeconds: number; now: Date },
): Promise<T | null> => {
  let payload: unknown
  try {
    ({ payload } = await jwtVerify(token, options.keys, {
      algorithms: ['RS256'], audience: options.audience, issuer: options.issuer,
      clockTolerance: CLOCK_TOLERANCE_SECONDS, currentDate: options.now,
    }))
  } catch (error) {
    if (error instanceof errors.JOSEError && !KEY_SET_FAILURES.has(error.code)) return null
    if (error instanceof errors.JOSEError || error instanceof SigningKeysUnavailableError) {
      throw new SigningKeysUnavailableError()
    }
    throw error
  }
  const claims = schema.safeParse(payload)
  if (!claims.success) return null
  const { exp, iat } = claims.data
  const fromFuture = iat > Math.floor(options.now.getTime() / 1000) + CLOCK_TOLERANCE_SECONDS
  return exp <= iat || exp - iat > options.maxSeconds || fromFuture ? null : claims.data
}

export type ProductProofs = {
  /** The person, organisation and team UnlikeOtherAI vouches for, and their credential epoch. */
  identity: { subject: string; organizationId: string; teamId: string; tokenVersion: number }
  requestId: string
  /** After this moment the signed call can no longer be presented. */
  usableUntil: Date
  tool: string
}

export type ProductProofInput = {
  audience: string
  body: unknown
  headers: Record<string, unknown>
  keys: { context: JWTVerifyGetKey; uoa: JWTVerifyGetKey }
  now: Date
  registration: ProductRegistration
  uoaIssuer: string
}

const header = (headers: Record<string, unknown>, name: string, code: string): string => {
  const value = headers[name]
  if (typeof value === 'string' && value) return value
  throw new ProductProofError(code, `Send one ${name} header with the call.`)
}

/**
 * The two proofs that travel with a product's key: UnlikeOtherAI's pass for one person in one team, and
 * the product's own signature under exactly this call. Both have to name the same person and each other.
 */
export const verifyProductProofs = async (input: ProductProofInput): Promise<ProductProofs> => {
  const { audience, headers, keys, now, registration } = input
  const call = CallSchema.safeParse(input.body)
  if (!call.success) {
    throw new ProductProofError('PRODUCT_CALL_INVALID', 'Send one tools/call request at a time.')
  }
  const { arguments: args, name: tool } = call.data.params
  if (!registration.tools.includes(tool)) {
    throw new ProductProofError('PRODUCT_TOOL_NOT_ALLOWED', 'This product may not use that tool.')
  }

  const pass = header(headers, 'x-uoa-delegation', 'PRODUCT_DELEGATION_REQUIRED')
  const signature = header(headers, 'x-app-context', 'PRODUCT_CONTEXT_REQUIRED')

  const delegation = await verified(pass, DelegationSchema, {
    audience, issuer: input.uoaIssuer, keys: keys.uoa, maxSeconds: MAX_DELEGATION_SECONDS, now,
  })
  if (!delegation || delegation.source_domain !== registration.sourceDomain
    || delegation.product !== registration.product
    || delegation.active.orgId !== delegation.org.org_id
    || !delegation.scope.split(/\s+/u).includes('ai.invoke')) {
    throw new ProductProofError('PRODUCT_DELEGATION_INVALID', 'The UnlikeOtherAI delegation was refused.')
  }

  const context = await verified(signature, ContextSchema, {
    audience, issuer: registration.contextIssuer, keys: keys.context, maxSeconds: MAX_CONTEXT_SECONDS, now,
  })
  if (!context || context.sub !== delegation.sub || context.delegation_jti !== delegation.jti
    || context.tool !== tool || context.args_sha256.toLowerCase() !== deepCrmArgumentsSha256(args)) {
    throw new ProductProofError('PRODUCT_CONTEXT_INVALID', 'The signed context does not match this call.')
  }

  return {
    identity: {
      subject: delegation.sub, organizationId: delegation.org.org_id, teamId: delegation.active.teamId,
      tokenVersion: delegation.tv,
    },
    requestId: context.requestId,
    tool,
    usableUntil: new Date((context.exp + CLOCK_TOLERANCE_SECONDS) * 1000),
  }
}
