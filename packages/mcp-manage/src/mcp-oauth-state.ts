import crypto from 'node:crypto'

import type { Prisma, PrismaClient } from '@prisma/client'
import { TeamScopeError } from '@nessie/db'
import { freshTeamAuthority } from '@nessie/runtime'
import { z } from 'zod'

/**
 * One-shot authorization state for the MCP OAuth handshake.
 *
 * Split out of `mcp-oauth.ts` because persisting a short-lived correlation
 * token is its own responsibility: `startOAuth` writes it, the API callback
 * (possibly in another process) reads it exactly once, and neither needs to
 * know how the other half of the flow works.
 */

/**
 * Carries everything the callback needs so the dynamic flow never has to
 * re-discover metadata (which could have changed between start and callback —
 * TOCTOU on the token endpoint).
 */
export type OAuthStateRecord = {
  instanceId: string
  organizationId: string
  actorId: string
  teamId: string
  /** Comparison fields only; the fixed AUTH broker independently admits the original source. */
  originalAuthority: {
    kind: 'human_session'
    ref: string
    fence: string
    subjectVersion: string
  }
  /** epoch ms when this state token expires */
  expiresAt: number
  mode: 'static' | 'dynamic'
  redirectUri: string
  /**
   * PKCE verifier. Written in BOTH modes — an authorization-code flow without
   * proof of possession is a defect, and the callback must send back exactly
   * the verifier whose challenge was authorized (RFC 7636 §4.6).
   */
  codeVerifier?: string
  /** Client + endpoints resolved at start time (dynamic mode). */
  clientId?: string
  clientSecretRef?: string
  tokenEndpoint?: string
  /** RFC 8707 resource indicator the token is bound to (both modes). */
  resource?: string
  /** Endpoint selected at start; a catalog change invalidates this callback. */
  transportUrl?: string
}

export type OAuthStateStore = {
  put: (token: string, record: OAuthStateRecord) => Promise<void>
  take: (token: string) => Promise<OAuthStateRecord | null>
}
export type OAuthOriginal = Pick<OAuthStateRecord, 'organizationId' | 'teamId' | 'actorId' | 'originalAuthority'>

const stateSchema = z.object({
  instanceId: z.string().uuid(), organizationId: z.string().uuid(), actorId: z.string().uuid(),
  teamId: z.string().uuid(), originalAuthority: z.object({
    kind: z.literal('human_session'), ref: z.string().uuid(),
    fence: z.string().regex(/^\d+$/), subjectVersion: z.string().regex(/^\d+$/),
  }).strict(),
  expiresAt: z.number().int().positive(), mode: z.enum(['static', 'dynamic']),
  redirectUri: z.string().url(), codeVerifier: z.string().min(43).max(128),
  clientId: z.string().min(1).max(2000).optional(), clientSecretRef: z.string().min(1).max(2000).optional(),
  tokenEndpoint: z.string().url().optional(), resource: z.string().url().optional(),
  transportUrl: z.string().url().optional(),
}).strict()

/** A queued request cannot substitute its receipt for the interactive source of an OAuth callback. */
export const captureOAuthOriginal = async (): Promise<OAuthOriginal> => {
  const original = await freshTeamAuthority()
  const scope = original.scope
  if (scope.authorityKind !== 'human_session' || scope.principalKind !== 'user'
    || original.control.kind !== 'interactive_session') {
    throw new TeamScopeError('OAuth requires its original interactive person and session.')
  }
  return { teamId: scope.teamId, actorId: scope.principalId, organizationId: scope.organizationId,
    originalAuthority: { kind: 'human_session' as const, ref: scope.authorityRef,
      fence: scope.authorityFence, subjectVersion: scope.subjectVersion } }
}

export const verifyOAuthOriginal = async (record: OAuthOriginal): Promise<void> => {
  const original = await captureOAuthOriginal()
  if (record.teamId !== original.teamId || record.organizationId !== original.organizationId
    || record.actorId !== original.actorId || record.originalAuthority?.kind !== original.originalAuthority.kind
    || record.originalAuthority.ref !== original.originalAuthority.ref
    || record.originalAuthority.fence !== original.originalAuthority.fence
    || record.originalAuthority.subjectVersion !== original.originalAuthority.subjectVersion) {
    throw new TeamScopeError('OAuth must retain its independently admitted original source.')
  }
}

/** In-memory correlation data for unit tests; it confers no callback admission. */
export const createInMemoryStateStore = (): OAuthStateStore => {
  const map = new Map<string, OAuthStateRecord>()

  const purgeExpired = (now: number): void => {
    for (const [token, record] of map.entries()) {
      if (record.expiresAt <= now) {
        map.delete(token)
      }
    }
  }

  return {
    put: async (token, record) => {
      purgeExpired(Date.now())
      map.set(token, record)
    },
    take: async (token) => {
      const now = Date.now()
      purgeExpired(now)
      const record = map.get(token)
      if (!record) return null
      // Tokens are one-shot — delete on read regardless of expiry verdict.
      map.delete(token)
      if (record.expiresAt <= now) return null
      return record
    },
  }
}

/**
 * Postgres-backed state store (`mcp_oauth_states`) — the production default.
 * Works across processes: the worker's personal assistant can mint a flow the
 * API's callback completes. Rows are deleted on first read (one-shot) and
 * expired rows are purged opportunistically on every write.
 */
export const createPgOAuthStateStore = (prisma: PrismaClient): OAuthStateStore => ({
  put: async (token, record) => {
    stateSchema.parse(record)
    if (record.expiresAt <= Date.now() || record.expiresAt > Date.now() + STATE_TTL_MS) {
      throw new TeamScopeError('OAuth state must retain its bounded provider expiry.')
    }
    await verifyOAuthOriginal(record)
    await prisma.mcpOAuthState.deleteMany({
      where: { organizationId: record.organizationId, teamId: record.teamId,
        expiresAt: { lte: new Date() } },
    })
    const { expiresAt, ...payload } = record
    await prisma.mcpOAuthState.create({
      data: {
        token,
        organizationId: record.organizationId,
        teamId: record.teamId,
        payload: payload as unknown as Prisma.InputJsonValue,
        expiresAt: new Date(expiresAt),
      },
    })
    await verifyOAuthOriginal(record)
  },
  take: async (token) => {
    await captureOAuthOriginal()
    let row: { payload: unknown; expiresAt: Date }
    try {
      row = await prisma.mcpOAuthState.delete({ where: { token } })
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'P2025') return null
      throw error
    }
    if (row.expiresAt.getTime() <= Date.now()) return null
    const parsed = stateSchema.safeParse({
      ...(row.payload as Record<string, unknown>), expiresAt: row.expiresAt.getTime(),
    })
    if (!parsed.success) throw new TeamScopeError('Historical OAuth state has no original source proof.')
    await verifyOAuthOriginal(parsed.data)
    return parsed.data
  },
})

/**
 * Per-process singleton in-memory store, kept as the zero-config default for
 * tests. Routes and the worker wire `createPgOAuthStateStore` explicitly.
 */
export const defaultOAuthStateStore = createInMemoryStateStore()

/** 10 minutes per task #20 spec. */
export const STATE_TTL_MS = 10 * 60 * 1000

/**
 * Mint a cryptographically random `state` parameter. `base64url` keeps the
 * token URL-safe so providers don't mangle it in redirects.
 */
export const generateState = (): string =>
  crypto.randomBytes(32).toString('base64url')
