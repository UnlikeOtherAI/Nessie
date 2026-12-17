import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'

import {
  issueSessionToken,
  type SessionTokenClaims,
} from '../auth/session.js'
import { recordAuthSession } from './auth-session-registry.js'
import { LOCAL_AUTH_PROVIDER_ID } from './auth.js'
import { loadLocalSessionScope } from './local-session-scope.js'
import { nextPushRegistrationGeneration } from './push-registration-generation.js'
import { assertUoaSessionAdmission, UoaSessionAdmissionError } from './uoa-session-admission.js'
import { admitGuestSession } from './guest-session-admission.js'
import type { authorizeUoaRequest } from './uoa-request-authorization.js'

/** Build fresh or renewed access sessions from authoritative local context. */
export const createSessionIssuers = (input: {
  authSecret: string
  defaultProviderType: SessionTokenClaims['providerType']
  prisma: PrismaClient
  tokenTtlSeconds: number
  authorizeUoaRequest?: typeof authorizeUoaRequest
}) => {
  const buildLocalSession = async (
    userId: string,
    roles: string[],
    provider?: {
      providerId: string
      providerType: SessionTokenClaims['providerType']
    },
    options?: {
      // A refresh keeps the stable session id; a fresh login mints a new one.
      sessionId?: string
      uoaIdentity?: UoaSessionIdentity
      userAgent?: string | null
    },
  ) => {
    if ((provider?.providerType ?? input.defaultProviderType) === 'uoa') {
      throw new UoaSessionAdmissionError('refused')
    }
    const { sessionId, uoaIdentity, userAgent } = options ?? {}
    const scope = await loadLocalSessionScope(input.prisma, userId)
    const resolvedRoles = roles.length > 0 ? roles : [scope.role]

    const pushRegistrationVersion = (await nextPushRegistrationGeneration(input.prisma)).toString()
    const issued = (await issueSessionToken(
      {
        sub: userId,
        org: scope.organizationId,
        proj: scope.projectId,
        team: scope.teamId,
        roles: resolvedRoles,
        providerId: provider?.providerId ?? LOCAL_AUTH_PROVIDER_ID,
        providerType: provider?.providerType ?? input.defaultProviderType,
        tv: scope.tokenVersion,
        pv: pushRegistrationVersion,
        ...(uoaIdentity ? { uoaIdentity } : {}),
      },
      input.authSecret,
      input.tokenTtlSeconds,
      sessionId,
    ))
    // The AuthSession row makes this sid revocable (workstream 1e): upsert,
    // since a refresh rotation reissues the same sid.
    await recordAuthSession(input.prisma, {
      sessionId: issued.sessionId,
      userAgent,
      userId,
    })
    return issued
  }

  const buildSessionForUser = async (session: {
    organizationId: string
    projectId: string
    providerId: string
    providerType: SessionTokenClaims['providerType']
    roles: string[]
    sessionId?: string
    teamId: string
    uoaIdentity?: UoaSessionIdentity
    userAgent?: string | null
    userId: string
    /** A project guest's session: admitted and set up by `admitGuestSession`, never as a member. */
    standing?: 'guest'
  }) => {
    const guest = session.standing === 'guest'
      ? await admitGuestSession(input.prisma, session)
      : null
    const admittedRole = guest ? 'guest'
      : await assertUoaSessionAdmission(input.prisma, session, input.authorizeUoaRequest)
    // A guest's session opens one of their projects, or none when nothing is shared yet.
    const projectId = guest ? guest.projectIds[0] ?? session.projectId : session.projectId
    // Stamp the current revocation generation so a logout that happened between
    // this issue and the next request invalidates the token immediately.
    const user = await input.prisma.user.findUnique({
      where: { id: session.userId },
      select: { tokenVersion: true, uoaSub: true },
    })
    if (!user || (session.providerType === 'uoa' && (!user.uoaSub
      || user.uoaSub !== session.uoaIdentity?.subject))
      || session.providerType !== 'uoa' && (user.uoaSub || session.uoaIdentity)) throw new UoaSessionAdmissionError('refused')
    const pushRegistrationVersion = (await nextPushRegistrationGeneration(input.prisma)).toString()
    let ttlSeconds = input.tokenTtlSeconds
    const custodyId = session.uoaIdentity?.assuranceCredentialId
    if (custodyId) {
      const custody = await input.prisma.uoaAssuranceCredential.findUnique({
        where: { id: custodyId }, select: { expiresAt: true, revokedAt: true, subject: true,
          organizationId: true, teamId: true, tokenVersion: true },
      })
      if (!session.uoaIdentity || !custody || custody.revokedAt
        || custody.subject !== session.uoaIdentity.subject
        || custody.organizationId !== session.uoaIdentity.organizationId
        || custody.teamId !== session.uoaIdentity.teamId
        || custody.tokenVersion !== session.uoaIdentity.tokenVersion) throw new UoaSessionAdmissionError('refused')
      ttlSeconds = Math.min(ttlSeconds, Math.floor((custody.expiresAt.getTime() - Date.now()) / 1000))
      if (ttlSeconds <= 0) throw new UoaSessionAdmissionError('refused')
    }
    const issued = (await issueSessionToken(
      {
        sub: session.userId,
        org: session.organizationId,
        proj: projectId,
        team: session.teamId,
        roles: admittedRole ? [admittedRole] : session.roles,
        providerId: session.providerId,
        providerType: session.providerType,
        tv: user?.tokenVersion ?? 0,
        pv: pushRegistrationVersion,
        ...(session.uoaIdentity ? { uoaIdentity: session.uoaIdentity } : {}),
        ...(guest ? { standing: 'guest' as const } : {}),
      },
      input.authSecret,
      ttlSeconds,
      session.sessionId,
    ))
    // Same registry write as buildLocalSession — both issuance funnels record
    // the sid they mint so DELETE /sessions and password change can revoke it.
    await recordAuthSession(input.prisma, {
      sessionId: issued.sessionId,
      userAgent: session.userAgent,
      userId: session.userId,
    })
    return issued
  }

  return { buildLocalSession, buildSessionForUser }
}
