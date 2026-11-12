import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { PrismaClient, Prisma } from '@prisma/client'
import type { FastifyReply, FastifyRequest } from 'fastify'
import type { NessieConfig } from '@nessie/config'
import { AuthorizedActionContextSchema, captureActorAuthorityReference, type AuthorizedActionContext } from '@nessie/schemas'
import { captureSavedActorAuthority, prepareSavedActorAuthority, openSecret, sealSecret, stableJsonStringify,
  type EncryptionKeyRingInput, type HumanAuthorityAdmission } from '@nessie/runtime'

const PURPOSE = 'outbound-oauth-callback-v2'
export const OAUTH_BINDING_TTL_MS = 10 * 60_000
export const bindingDigest = (value: string): string => createHash('sha256').update(value).digest('base64url')
const validSecret = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value)
const same = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))
const setProofCookie = (reply: FastifyReply, name: string, value: string, secure: boolean, maxAge: number): void => {
  const previous = reply.getHeader('set-cookie')
  const cookies = Array.isArray(previous) ? previous.map(String) : previous ? [String(previous)] : []
  reply.header('Set-Cookie', [...cookies, name + '=' + value + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + maxAge
    + (secure ? '; Secure' : '')])
}
const cookieName = (id: string, secure: boolean) => (secure ? '__Host-' : '') + 'nessie-oauth-' + id
const cookieValue = (request: FastifyRequest, name: string): string | null => {
  const matches = (request.headers.cookie ?? '').split(';').map(value => value.trim()).filter(value => value.startsWith(name + '='))
  return matches.length === 1 ? matches[0]!.slice(name.length + 1) : null
}
export type OAuthBindingDeps = {
  prisma: PrismaClient
  encryptionKeyRing?: EncryptionKeyRingInput
  humanAuthority?: HumanAuthorityAdmission
  config: Pick<NessieConfig, 'mode'>
}
export class OAuthBindingError extends Error {
  constructor() { super('This connection must finish in the client that started it.'); this.name = 'OAuthBindingError' }
}

/** State is transferable; this independent proof never enters a provider URL. */
export const bindOutboundOAuth = async (
  deps: OAuthBindingDeps, request: FastifyRequest, reply: FastifyReply,
  actor: AuthorizedActionContext, state: string, callbackPath: string,
): Promise<void> => {
  const teamId = actor.tenant.teamId
  if (actor.actor.actorType !== 'user' || !teamId) throw new OAuthBindingError()
  const captured = await captureSavedActorAuthority(deps.prisma, {
    organizationId: actor.tenant.organizationId, teamId, userId: actor.actor.actorId,
  }, actor)
  if (captured.decision.status !== 'allowed') throw new OAuthBindingError()
  const challenge = request.headers['x-nessie-oauth-challenge']
  if (challenge !== undefined && !validSecret(challenge)) throw new OAuthBindingError()
  const browserSecret = challenge === undefined ? randomBytes(32).toString('base64url') : null
  const id = bindingDigest(state)
  const secure = deps.config.mode !== 'local'
  await deps.prisma.outboundOAuthBinding.deleteMany({ where: { expiresAt: { lte: new Date() } } })
  await deps.prisma.outboundOAuthBinding.create({ data: {
    id, callbackPath, organizationId: actor.tenant.organizationId, teamId, userId: actor.actor.actorId,
    authorizationOrigin: captureActorAuthorityReference(actor) as unknown as Prisma.InputJsonValue,
    clientChallenge: challenge ?? null, browserHash: browserSecret ? bindingDigest(browserSecret) : null,
    expiresAt: new Date(Date.now() + OAUTH_BINDING_TTL_MS),
  } })
  if (browserSecret) setProofCookie(reply, cookieName(id, secure), browserSecret, secure, OAUTH_BINDING_TTL_MS / 1000)
  reply.header('Cache-Control', 'no-store')
}

export type OAuthCallbackQuery = { state: string; code?: string; error?: string }
type StagedCallback = { query: OAuthCallbackQuery; proof: string }
const load = async (deps: OAuthBindingDeps, state: string, callbackPath: string) => {
  const row = await deps.prisma.outboundOAuthBinding.findUnique({ where: { id: bindingDigest(state) } })
  if (!row || row.callbackPath !== callbackPath || row.claimedAt || row.expiresAt <= new Date()) {
    throw new OAuthBindingError()
  }
  return row
}
const readStaged = (deps: OAuthBindingDeps, row: Awaited<ReturnType<typeof load>>, state: string): StagedCallback => {
  if (!row.callbackCiphertext || !row.proofHash || !deps.encryptionKeyRing) throw new OAuthBindingError()
  const value = JSON.parse(openSecret(deps.encryptionKeyRing, row.callbackCiphertext, PURPOSE)) as StagedCallback
  if (value.query?.state !== state || !validSecret(value.proof)
    || !same(bindingDigest(value.proof), row.proofHash)) throw new OAuthBindingError()
  return value
}
const requireOriginal = async (deps: OAuthBindingDeps, row: Awaited<ReturnType<typeof load>>) => {
  const authority = await prepareSavedActorAuthority(deps.prisma, { organizationId: row.organizationId,
    teamId: row.teamId, userId: row.userId, origin: row.authorizationOrigin }, deps.humanAuthority)
  if (authority.decision.status !== 'allowed') throw new OAuthBindingError()
  return authority
}

const claim = async (deps: OAuthBindingDeps, row: Awaited<ReturnType<typeof load>>): Promise<void> => {
  const authority = await requireOriginal(deps, row)
  await deps.prisma.$transaction(async tx => {
    const decision = await authority.consume(tx, row.authorizationOrigin)
    if (decision.status !== 'allowed') throw new OAuthBindingError()
    const claimed = await tx.outboundOAuthBinding.updateMany({ where: {
      id: row.id, claimedAt: null, proofHash: row.proofHash, expiresAt: { gt: new Date() },
    }, data: { claimedAt: new Date(), callbackCiphertext: null, proofHash: null } })
    if (claimed.count !== 1) throw new OAuthBindingError()
  })
}

/** GET stages an encrypted result only. Neither browser nor native GET may exchange credentials. */
export const admitOutboundOAuthCallback = async (
  deps: OAuthBindingDeps, request: FastifyRequest, reply: FastifyReply, callbackPath: string, query: OAuthCallbackQuery,
): Promise<string | null> => {
  const row = await load(deps, query.state, callbackPath)
  const secure = deps.config.mode !== 'local'
  if (!row.clientChallenge) {
    const secret = cookieValue(request, cookieName(row.id, secure))
    if (!validSecret(secret) || !row.browserHash || !same(bindingDigest(secret), row.browserHash)) {
      throw new OAuthBindingError()
    }
  }
  if (!deps.encryptionKeyRing) throw new OAuthBindingError()
  let proof = randomBytes(32).toString('base64url')
  const saved = await deps.prisma.outboundOAuthBinding.updateMany({
    where: { id: row.id, claimedAt: null, proofHash: null, expiresAt: { gt: new Date() } },
    data: { proofHash: bindingDigest(proof),
      callbackCiphertext: sealSecret(deps.encryptionKeyRing, JSON.stringify({ query, proof }), PURPOSE) },
  })
  if (saved.count !== 1) {
    // A lost GET response must be able to deliver its original result cookie or
    // native return again. It cannot replace a result or reopen a claimed flow.
    const staged = readStaged(deps, await load(deps, query.state, callbackPath), query.state)
    if (stableJsonStringify(staged.query) !== stableJsonStringify(query)) throw new OAuthBindingError()
    proof = staged.proof
  }
  if (row.clientChallenge) return 'nessie://auth/callback?' + new URLSearchParams({ kind: 'connection', state: query.state, proof }).toString()
  setProofCookie(reply, cookieName(row.id, secure) + '-result', proof, secure, OAUTH_BINDING_TTL_MS / 1000)
  return null
}

/** Authenticated completion shares the same atomic claim for both original-client proof formats. */
export const completeOutboundOAuthBinding = async (
  deps: OAuthBindingDeps, actor: AuthorizedActionContext, callbackPath: string,
  input: { state: string; verifier?: string; proof?: string },
  browser?: { request: FastifyRequest; reply: FastifyReply },
): Promise<OAuthCallbackQuery | null> => {
  const row = await load(deps, input.state, callbackPath)
  const origin = AuthorizedActionContextSchema.safeParse(row.authorizationOrigin)
  if (actor.actor.actorType !== 'user' || actor.actor.actorId !== row.userId
    || actor.tenant.organizationId !== row.organizationId || actor.tenant.teamId !== row.teamId
    || !origin.success || stableJsonStringify(origin.data.actionContext.uoaIdentity ?? null)
      !== stableJsonStringify(actor.actionContext.uoaIdentity ?? null)) throw new OAuthBindingError()
  const secure = deps.config.mode !== 'local'
  let proof = input.proof
  if (row.clientChallenge) {
    if (!validSecret(input.verifier) || !same(bindingDigest(input.verifier), row.clientChallenge)) {
      throw new OAuthBindingError()
    }
  } else {
    if (!browser || input.verifier !== undefined || input.proof !== undefined) throw new OAuthBindingError()
    const secret = cookieValue(browser.request, cookieName(row.id, secure))
    if (!validSecret(secret) || !row.browserHash || !same(bindingDigest(secret), row.browserHash)) {
      throw new OAuthBindingError()
    }
    // Polling before the provider returns is not completion and never consumes state.
    if (!row.callbackCiphertext && !row.proofHash) return null
    proof = cookieValue(browser.request, cookieName(row.id, secure) + '-result') ?? undefined
    // A poll can race the GET response that delivers the HttpOnly result cookie.
    if (proof === undefined) return null
  }
  if (!validSecret(proof) || !row.proofHash || !same(bindingDigest(proof), row.proofHash)
    || !row.callbackCiphertext || !deps.encryptionKeyRing) throw new OAuthBindingError()
  const { query } = readStaged(deps, row, input.state)
  await claim(deps, row)
  if (!row.clientChallenge && browser) {
    setProofCookie(browser.reply, cookieName(row.id, secure), '', secure, 0)
    setProofCookie(browser.reply, cookieName(row.id, secure) + '-result', '', secure, 0)
  }
  return query
}
