import type { NessieConfig } from '@nessie/config'
import { createAuthControlAdmitter, getAuthControl, TeamScopeError } from '@nessie/db'
import { createTeamSessionAdmitter, freshTeamAuthority, withTeamAuthority,
  type EncryptionKeyRingInput, type LocalBootstrapControl } from '@nessie/runtime'
import { ensureSharedChannelRootInTransaction } from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'

import { hashPassword } from '../auth/password.js'
import { buildAdmittedMeResponse } from './admitted-me-response.js'
import { seedDefaultPolicies } from './policy-seed.js'
import { issueAdmittedRefreshCookie } from './refresh-cookie-team-admission.js'
import { createSessionIssuers } from './session-issuers.js'
import { ensureSystemAgentsForMember } from './system-agents-bootstrap.js'

/** Only the genuine process's fixed first-owner consume supplies this session source. */
export const establishLocalBootstrapSession = async (input: {
  authSecret: string; config: NessieConfig; encryption: EncryptionKeyRingInput; prisma: PrismaClient
  bootstrap: LocalBootstrapControl; token: string; email: string; displayName: string; password: string
  userAgent?: string | null; onBootstrapError: (error: unknown) => void
}) => {
  const source = await input.bootstrap.consume({ token: input.token, email: input.email,
    displayName: input.displayName, passwordHash: await hashPassword(input.password),
    userAgent: (input.userAgent ?? '').slice(0, 512) })
  const proof = Object.freeze({ source })
  const probes = createAuthControlAdmitter({ verify: async (presented) => {
    if (presented !== proof) throw new TeamScopeError()
    return { kind: 'session_probe', issuerId: 'nessie.session.v1', principalId: source.principalId,
      subjectVersion: source.subjectVersion, organizationId: source.organizationId, teamId: source.teamId,
      authorityRef: source.authorityRef, authorityFence: source.authorityFence,
      evidenceDigest: source.evidenceDigest, expiresAt: Math.min(Date.now() + 30_000, source.expiresAt) }
  } })
  const admit = createTeamSessionAdmitter<typeof proof>({ settings: null, uoaConfigured: false,
    resolveAuthority: async (presented) => getAuthControl().inspectSession(await probes.admit(presented),
      { sessionId: source.authorityRef }) })
  const authority = await admit.authorize(proof)
  return withTeamAuthority(authority, async () => {
    const root = await input.prisma.$transaction((tx) =>
      ensureSharedChannelRootInTransaction(tx, source.organizationId))
    await seedDefaultPolicies(input.prisma, source.organizationId, source.principalId)
    await ensureSystemAgentsForMember(input.prisma, { organizationId: source.organizationId,
      userId: source.principalId }, input.onBootstrapError)
    const session = await createSessionIssuers({ prisma: input.prisma, authSecret: input.authSecret,
      tokenTtlSeconds: input.config.auth.tokenTtlSeconds, defaultProviderType: 'local-bootstrap',
    }).buildSessionForUser({ organizationId: source.organizationId, teamId: source.teamId,
      projectId: root.projectId, userId: source.principalId, sessionId: source.authorityRef,
      providerId: 'local-bootstrap', providerType: 'local-bootstrap', roles: [] })
    const cookie = await issueAdmittedRefreshCookie({ ttlSeconds: input.config.auth.refreshTokenTtlSeconds,
      userAgent: input.userAgent, encryption: input.encryption })
    const me = await buildAdmittedMeResponse(input.prisma, session.claims, input.config)
    const final = await freshTeamAuthority()
    if (final.organizationRole !== 'owner' || me.user.roleIds.length !== 1 || me.user.roleIds[0] !== 'owner'
      || session.claims.sid !== source.authorityRef || session.claims.sg !== source.authorityFence) {
      throw new TeamScopeError()
    }
    return { token: session.token, claims: session.claims, me, cookie }
  })
}
