/**
 * Proof that the person is present now, for showing a secret
 * (docs/secret-management-spec.md → "Showing a secret").
 *
 * A valid session is not proof. The person proves it again through the
 * mechanism their install already has for a signed-in person: on an
 * organisation bound to the sign-in service, the service's action
 * verification (a code it sends, and their authenticator when it asks); on an
 * unbound install, their own password. Neither is offered in the other's
 * place, and an install with neither refuses. A proof is one row bound to the
 * exact session, person, organisation and team, good for
 * `SECRET_REVEAL_FRESHNESS_SECONDS`.
 *
 * A wrong password or code is `403 SECRET_REVEAL_VERIFICATION_FAILED`, never
 * a 401: the session itself is fine, and a 401 makes a client renew the
 * session and send the same password again.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { FastifyRequest } from 'fastify'
import type { Prisma, PrismaClient } from '@prisma/client'
import { EPHEMERAL_TOKEN_KIND, writeAuditEntryInTransaction } from '@nessie/db'
import {
  loadUoaDelegatedIdentitySettings,
  UoaInteractiveActionRequiredError,
  UoaOrgRequestRejectedError,
  UoaOrgRequestUnavailableError,
  verifyUoaHumanAction,
  type UoaAssuranceResolver,
  type UoaOrgRequestDeps,
} from '@nessie/runtime'
import {
  SECRET_REVEAL_FRESHNESS_SECONDS,
  SecretRevealChallengeSchema,
  type AuthorizedActionContext,
  type SecretRevealChallenge,
  type SecretRevealVerificationMethod,
  type SecretRevealVerificationState,
  type VerifySecretRevealBody,
} from '@nessie/schemas'

import { verifyPassword } from '../auth/password.js'

export class SecretRevealError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409 | 429 | 502 | 503,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'SecretRevealError'
  }
}

/** The person and session a proof belongs to. Only `interactivePresence` builds one. */
export type RevealPresence = Readonly<{
  actor: AuthorizedActionContext
  organizationId: string
  sessionId: string
  teamId: string
  userId: string
}>

const PERSON_ONLY = 'Only a signed-in person can see a saved secret, in their own session.'

/**
 * A person's own interactive session, and nothing that acts for them: not an
 * agent, a paired agent or MCP client (their credentials never reach this
 * route), a voice or machine credential, a site-agent host handoff, or a
 * delegated identity. Every one of these is a structural fact of the request.
 */
export const interactivePresence = (
  request: Pick<FastifyRequest, 'authenticatedWith' | 'agentCredential' | 'voiceCredential'>,
  actor: AuthorizedActionContext,
): RevealPresence => {
  const context = actor.actionContext
  const sessionId = context.sessionId
  const teamId = actor.tenant.teamId
  if (request.authenticatedWith !== 'session' || request.agentCredential || request.voiceCredential
    || actor.actor.actorType !== 'user' || context.agentCredentialId || context.siteAgentHost
    || context.machinePurpose || context.agentId
    || (context.effectiveUserId && context.effectiveUserId !== actor.actor.actorId)
    || !sessionId || !teamId) {
    throw new SecretRevealError(403, 'SECRET_REVEAL_PERSON_ONLY', PERSON_ONLY)
  }
  return Object.freeze({ actor, organizationId: actor.tenant.organizationId, sessionId, teamId,
    userId: actor.actor.actorId })
}

/** Which proof this person gives here, decided by the install, never by what the person has. */
export const revealVerificationMethod = async (
  prisma: PrismaClient, presence: RevealPresence,
): Promise<SecretRevealVerificationMethod> => {
  const [organization, user] = await Promise.all([
    prisma.organization.findUnique({ where: { id: presence.organizationId }, select: { externalOrgId: true } }),
    prisma.user.findUnique({ where: { id: presence.userId }, select: { passwordHash: true, uoaSub: true } }),
  ])
  if (!organization || !user) return 'unavailable'
  if (organization.externalOrgId) {
    const identity = presence.actor.actionContext.uoaIdentity
    return identity?.tokenVersion != null && user.uoaSub === identity.subject
      && loadUoaDelegatedIdentitySettings() !== null ? 'sso_code' : 'unavailable'
  }
  return user.uoaSub === null && user.passwordHash ? 'password' : 'unavailable'
}

const REVEAL_KIND = EPHEMERAL_TOKEN_KIND.SECRET_REVEAL_VERIFICATION

const presenceSubjectId = (presence: RevealPresence): string =>
  `${presence.organizationId}:${presence.teamId}:${presence.userId}:${presence.sessionId}`

type StoredRevealPayload = {
  teamId: string
  sessionId: string
  method: string
  status: string
  challengeNonce: string | null
  uoaChallengeId: string | null
  verifiedAt: string | null
}

const parseRevealPayload = (value: Prisma.JsonValue): StoredRevealPayload | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const p = value as Record<string, unknown>
  if (typeof p.teamId !== 'string' || typeof p.sessionId !== 'string'
    || typeof p.method !== 'string' || typeof p.status !== 'string') return null
  return {
    teamId: p.teamId,
    sessionId: p.sessionId,
    method: p.method,
    status: p.status,
    challengeNonce: typeof p.challengeNonce === 'string' ? p.challengeNonce : null,
    uoaChallengeId: typeof p.uoaChallengeId === 'string' ? p.uoaChallengeId : null,
    verifiedAt: typeof p.verifiedAt === 'string' ? p.verifiedAt : null,
  }
}

/** The live proof's end, or null. Read again inside the reveal's own transaction. */
export const freshRevealVerifiedUntil = async (
  db: PrismaClient | Prisma.TransactionClient, presence: RevealPresence,
): Promise<Date | null> => {
  const rows = await db.ephemeralAuthToken.findMany({
    where: {
      kind: REVEAL_KIND,
      subjectId: presenceSubjectId(presence),
      expiresAt: { gt: new Date() },
    },
    orderBy: { expiresAt: 'desc' },
    select: { expiresAt: true, payload: true },
  })
  const verified = rows.find((row) => parseRevealPayload(row.payload)?.status === 'verified')
  return verified?.expiresAt ?? null
}

export const readRevealVerificationState = async (
  prisma: PrismaClient, presence: RevealPresence,
): Promise<SecretRevealVerificationState> => {
  const [method, verifiedUntil] = await Promise.all([
    revealVerificationMethod(prisma, presence), freshRevealVerifiedUntil(prisma, presence),
  ])
  return { method, verifiedUntil: verifiedUntil?.toISOString() ?? null }
}

/** The sign-in service checks a code against exactly this proof request and no other. */
const actionDigest = (presence: RevealPresence, row: { id: string; challengeNonce: string | null }): string =>
  createHash('sha256').update(JSON.stringify([
    'nessie.secret-reveal.v1', row.id, presence.userId, presence.organizationId, presence.teamId,
    presence.sessionId, row.challengeNonce,
  ])).digest('hex')

const CHALLENGE_DESCRIPTION = 'Show saved passwords and keys in Nessie'
const PENDING_LIFETIME_MS = 10 * 60_000

const unavailable = () => new SecretRevealError(409, 'SECRET_REVEAL_VERIFICATION_UNAVAILABLE',
  'This account cannot prove it is you here, so saved secrets cannot be shown.')

const fromUoa = (error: unknown): never => {
  if (error instanceof UoaInteractiveActionRequiredError) throw unavailable()
  if (error instanceof UoaOrgRequestRejectedError) {
    if (error.statusCode === 429) throw new SecretRevealError(429, 'SECRET_REVEAL_VERIFICATION_RATE_LIMITED',
      'Too many attempts. Wait a few minutes and try again.')
    throw new SecretRevealError(403, 'SECRET_REVEAL_VERIFICATION_FAILED',
      error.upstreamCode === 'TWOFA_ENROLLMENT_REQUIRED'
        ? 'Your organisation requires an authenticator. Set it up with your sign-in provider first.'
        : 'That code did not work. Check it, or send a new one.')
  }
  if (error instanceof UoaOrgRequestUnavailableError) throw new SecretRevealError(503,
    'SECRET_REVEAL_VERIFICATION_UNAVAILABLE_NOW', 'Signing in again is not available right now. Try again shortly.')
  throw error
}

type UoaDeps = { assuranceResolver?: UoaAssuranceResolver; transport?: UoaOrgRequestDeps }

/** Ask the sign-in service to send this person a code for this session's proof. */
export const startRevealChallenge = async (
  prisma: PrismaClient, presence: RevealPresence, deps: UoaDeps = {},
): Promise<SecretRevealChallenge> => {
  const method = await revealVerificationMethod(prisma, presence)
  if (method === 'unavailable') throw unavailable()
  if (method !== 'sso_code') throw new SecretRevealError(400, 'SECRET_REVEAL_CHALLENGE_NOT_USED',
    'Confirm with your password instead.')
  const id = randomUUID()
  const challengeNonce = randomBytes(24).toString('base64url')
  const basePayload: StoredRevealPayload = {
    teamId: presence.teamId,
    sessionId: presence.sessionId,
    method,
    status: 'pending',
    challengeNonce,
    uoaChallengeId: null,
    verifiedAt: null,
  }
  await prisma.ephemeralAuthToken.create({
    data: {
      kind: REVEAL_KIND,
      lookupKey: id,
      organizationId: presence.organizationId,
      userId: presence.userId,
      subjectId: presenceSubjectId(presence),
      payload: basePayload,
      expiresAt: new Date(Date.now() + PENDING_LIFETIME_MS),
    },
  })
  const row = { id, challengeNonce }
  let challenge: SecretRevealChallenge
  try {
    challenge = SecretRevealChallengeSchema.parse(await verifyUoaHumanAction(prisma, presence.actor, {
      actionDigest: actionDigest(presence, row), description: CHALLENGE_DESCRIPTION,
    }, deps.assuranceResolver, deps.transport))
  } catch (error) {
    await prisma.ephemeralAuthToken.deleteMany({ where: { kind: REVEAL_KIND, lookupKey: row.id } }).catch(() => undefined)
    return fromUoa(error)
  }
  await prisma.ephemeralAuthToken.update({
    where: { kind_lookupKey: { kind: REVEAL_KIND, lookupKey: row.id } },
    data: { payload: { ...basePayload, uoaChallengeId: challenge.challengeId } },
  })
  return challenge
}

type AuditOrigin = { ipAddress: string | null; requestId: string; userAgent: string | null }

/**
 * Check the person's proof and, when it holds, record a proof for this session
 * that lasts `SECRET_REVEAL_FRESHNESS_SECONDS`. Audited in the same transaction.
 */
export const verifyRevealPresence = async (
  prisma: PrismaClient, presence: RevealPresence, body: VerifySecretRevealBody, origin: AuditOrigin,
  deps: UoaDeps = {},
): Promise<Date> => {
  const method = await revealVerificationMethod(prisma, presence)
  if (method === 'unavailable') throw unavailable()
  const now = Date.now()
  const expiresAt = new Date(now + SECRET_REVEAL_FRESHNESS_SECONDS * 1_000)
  let pendingId: string | null = null
  if (method === 'password') {
    if (!('currentPassword' in body)) throw new SecretRevealError(400, 'SECRET_REVEAL_PASSWORD_REQUIRED',
      'Enter your password.')
    const user = await prisma.user.findUnique({ where: { id: presence.userId }, select: { passwordHash: true } })
    if (!user?.passwordHash || !(await verifyPassword(body.currentPassword, user.passwordHash))) {
      throw new SecretRevealError(403, 'SECRET_REVEAL_VERIFICATION_FAILED', 'That password is not right.')
    }
  } else {
    if (!('verification' in body)) throw new SecretRevealError(400, 'SECRET_REVEAL_CODE_REQUIRED',
      'Enter the code that was sent to you.')
    const candidates = await prisma.ephemeralAuthToken.findMany({
      where: {
        kind: REVEAL_KIND,
        subjectId: presenceSubjectId(presence),
        expiresAt: { gt: new Date(now) },
      },
      select: { lookupKey: true, payload: true },
    })
    const pendingRow = candidates.find((row) => {
      const p = parseRevealPayload(row.payload)
      return p?.method === 'sso_code' && p.status === 'pending' && p.uoaChallengeId === body.verification.challengeId
    })
    const pending = pendingRow
      ? { id: pendingRow.lookupKey, challengeNonce: parseRevealPayload(pendingRow.payload)?.challengeNonce ?? null }
      : null
    if (!pending) throw new SecretRevealError(409, 'SECRET_REVEAL_CHALLENGE_STALE', 'Send a new code and try again.')
    try {
      await verifyUoaHumanAction(prisma, presence.actor, { actionDigest: actionDigest(presence, pending),
        description: CHALLENGE_DESCRIPTION, verification: body.verification }, deps.assuranceResolver, deps.transport)
    } catch (error) {
      return fromUoa(error)
    }
    pendingId = pending.id
  }
  await prisma.$transaction(async (tx) => {
    if (pendingId) {
      // One code proves one request: a second check of the same code finds nothing pending.
      await tx.$queryRaw`SELECT lookup_key FROM ephemeral_auth_tokens WHERE kind = ${REVEAL_KIND} AND lookup_key = ${pendingId} FOR UPDATE`
      const locked = await tx.ephemeralAuthToken.findUnique({
        where: { kind_lookupKey: { kind: REVEAL_KIND, lookupKey: pendingId } },
      })
      const lockedPayload = locked ? parseRevealPayload(locked.payload) : null
      if (!locked || !lockedPayload || lockedPayload.status !== 'pending') {
        throw new SecretRevealError(409, 'SECRET_REVEAL_CHALLENGE_STALE',
          'Send a new code and try again.')
      }
      await tx.ephemeralAuthToken.update({
        where: { kind_lookupKey: { kind: REVEAL_KIND, lookupKey: pendingId } },
        data: {
          expiresAt,
          payload: { ...lockedPayload, status: 'verified', verifiedAt: new Date(now).toISOString() },
        },
      })
    } else {
      await tx.ephemeralAuthToken.create({
        data: {
          kind: REVEAL_KIND,
          lookupKey: randomUUID(),
          organizationId: presence.organizationId,
          userId: presence.userId,
          subjectId: presenceSubjectId(presence),
          expiresAt,
          payload: {
            teamId: presence.teamId,
            sessionId: presence.sessionId,
            method,
            status: 'verified',
            challengeNonce: null,
            uoaChallengeId: null,
            verifiedAt: new Date(now).toISOString(),
          },
        },
      })
    }
    await tx.ephemeralAuthToken.deleteMany({
      where: { kind: REVEAL_KIND, userId: presence.userId, expiresAt: { lte: new Date(now) } },
    })
    await writeAuditEntryInTransaction(tx, {
      organizationId: presence.organizationId, teamId: presence.teamId, actorType: 'user', actorId: presence.userId,
      action: 'secret.reveal_verified', resourceType: 'secret_reveal_verification', resourceId: presence.userId,
      outcome: 'success', metadata: { method, verifiedUntil: expiresAt.toISOString() },
      requestId: origin.requestId, ipAddress: origin.ipAddress, userAgent: origin.userAgent,
    })
  })
  return expiresAt
}
