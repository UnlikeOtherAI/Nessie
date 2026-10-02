import type { AuthProviderConfig, NessieConfig } from '@nessie/config'
import { createAuthControlAdmitter, getAuthControl, TeamScopeError } from '@nessie/db'
import { createTeamSessionAdmitter, freshTeamAuthority,
  TeamAuthorityRecordSchema, updateCurrentPersonalPreferences, withTeamAuthority,
  type EncryptionKeyRingInput, type TeamAdmissionDependencies } from '@nessie/runtime'
import { isAdminRole, type UserPreferences } from '@nessie/schemas'
import { ensureSharedChannelRootInTransaction } from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'

import { buildAdmittedMeResponse } from './admitted-me-response.js'
import { exchangeExternalAuthCode } from './external-auth.js'
import { seedDefaultPolicies } from './policy-seed.js'
import { issueAdmittedRefreshCookie } from './refresh-cookie-team-admission.js'
import { createSessionIssuers } from './session-issuers.js'
import { ensureSystemAgentsForMember } from './system-agents-bootstrap.js'
import { bindOriginalUoaExchange } from './uoa-exchange-binding.js'

type Dependencies = Omit<TeamAdmissionDependencies<string>, 'resolveAuthority' | 'confirmLiveAuthority'>

/** Only this actual confidential code exchange creates the private directory/session intent. */
export const establishUoaCodeSession = async (input: {
  authSecret: string
  config: NessieConfig
  encryption: EncryptionKeyRingInput
  prisma: PrismaClient
  provider: AuthProviderConfig
  code: string
  codeVerifier: string
  redirectUri: string
  theme?: Parameters<typeof exchangeExternalAuthCode>[1]['theme']
  locale?: UserPreferences['language']
  userAgent?: string | null
  clientType?: Parameters<typeof issueAdmittedRefreshCookie>[0]['clientType']
  deps?: Dependencies
  onBootstrapError: (error: unknown) => void
}) => {
  if (input.provider.type !== 'uoa' || !input.provider.enabled) throw new TeamScopeError()
  const exchanged = await exchangeExternalAuthCode(input.provider, {
    code: input.code, codeVerifier: input.codeVerifier, redirectUri: input.redirectUri, theme: input.theme,
  }, input.deps)
  const exchange = exchanged.uoaSession
  if (!exchange) throw new TeamScopeError('The original renewable UnlikeOtherAI exchange is required.')
  const verified = await bindOriginalUoaExchange({ exchange, provider: input.provider, deps: input.deps })
  const { binding: bound, identity, settings } = verified
  const auth = getAuthControl()
  const source = TeamAuthorityRecordSchema.parse(await auth.issueScopedSession(await verified.control(), {
    intentId: bound.intentId, intentFence: bound.intentFence, userAgent: (input.userAgent ?? '').slice(0, 512),
  }))
  if (source.principalId !== bound.userId || source.organizationId !== bound.organizationId
    || source.teamId !== bound.teamId || source.authorityKind !== 'human_session'
    || source.uoaSubject !== identity.subject || source.externalOrganizationId !== identity.organizationId
    || source.externalTeamId !== identity.teamId || source.uoaTokenVersion !== identity.tokenVersion) {
    throw new TeamScopeError('The original issued session binding changed.')
  }
  // A real SID can be admitted before any Project exists. This private probe
  // derives only from the actual fixed issuance result, never a request tuple.
  const sessionProof = Object.freeze({ source })
  const probes = createAuthControlAdmitter({ verify: async (proof) => {
    if (proof !== sessionProof) throw new TeamScopeError()
    // Re-enter through the still-live original exchange. The issued record's
    // first 30-second admission is not the lifetime of its native SID.
    const exchangeControl = await verified.control()
    return { kind: 'session_probe', issuerId: 'nessie.session.v1', principalId: source.principalId,
      subjectVersion: source.subjectVersion, organizationId: source.organizationId, teamId: source.teamId,
      authorityRef: source.authorityRef, authorityFence: source.authorityFence,
      externalOrganizationId: source.externalOrganizationId, externalTeamId: source.externalTeamId,
      uoaSubject: source.uoaSubject, uoaTokenVersion: String(source.uoaTokenVersion),
      evidenceDigest: source.evidenceDigest, expiresAt: exchangeControl.expiresAt }
  } })
  const admit = createTeamSessionAdmitter<typeof sessionProof>({ ...input.deps, settings, uoaConfigured: true,
    resolveAuthority: async (proof) => auth.inspectSession(await probes.admit(proof),
      { sessionId: source.authorityRef }),
  })
  const authority = await admit.authorize(sessionProof)
  return withTeamAuthority(authority, async () => {
    const root = await input.prisma.$transaction((tx) =>
      ensureSharedChannelRootInTransaction(tx, source.organizationId))
    const current = await freshTeamAuthority()
    if (isAdminRole(current.organizationRole)) await seedDefaultPolicies(input.prisma,
      source.organizationId, source.principalId)
    await ensureSystemAgentsForMember(input.prisma, { organizationId: source.organizationId,
      userId: source.principalId }, input.onBootstrapError)
    const session = await createSessionIssuers({ prisma: input.prisma, authSecret: input.authSecret,
      tokenTtlSeconds: input.config.auth.tokenTtlSeconds, defaultProviderType: 'local-bootstrap',
    }).buildSessionForUser({ organizationId: source.organizationId, teamId: source.teamId,
      projectId: root.projectId, userId: source.principalId, sessionId: source.authorityRef,
      providerId: input.provider.providerId, providerType: 'uoa', roles: [], uoaIdentity: identity })
    const cookie = await issueAdmittedRefreshCookie({ ttlSeconds: input.config.auth.refreshTokenTtlSeconds,
      userAgent: input.userAgent, clientType: input.clientType, encryption: input.encryption,
      uoa: { configUrl: exchange.configUrl, refreshToken: exchange.refreshToken,
        expiresAt: new Date(verified.lifetime.refreshExpiresAt) } })
    let localeWriteFailed = false
    if (input.locale) {
      try { await updateCurrentPersonalPreferences({ language: input.locale }) }
      catch { localeWriteFailed = true }
    }
    const me = await buildAdmittedMeResponse(input.prisma, session.claims, input.config, input.deps)
    const final = await freshTeamAuthority()
    if (JSON.stringify(session.claims.roles) !== JSON.stringify(final.organizationRole ? [final.organizationRole] : [])
      || JSON.stringify(me.user.roleIds) !== JSON.stringify(session.claims.roles)) throw new TeamScopeError()
    return { token: session.token, claims: session.claims, me, cookie,
      ...(localeWriteFailed ? { localeWriteFailed: true } : {}) }
  })
}
