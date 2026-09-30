import { randomBytes } from 'node:crypto'

import type { AuthProviderConfig, NessieConfig } from '@nessie/config'
import { createAuthControlAdmitter, getAuthControl, TeamScopeError } from '@nessie/db'
import { createTeamSessionAdmitter, decryptWithKeyRing, encryptWithKeyRing, freshTeamAuthority,
  TeamAuthorityRecordSchema, toEncryptionKeyRing, updateCurrentPersonalPreferences,
  withTeamAuthority, withoutTeamAuthority, type EncryptionKeyRingInput,
  type TeamAdmissionDependencies } from '@nessie/runtime'
import { isAdminRole, type UserPreferences } from '@nessie/schemas'
import { ensureSharedChannelRootInTransaction } from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'

import { buildAdmittedMeResponse } from './admitted-me-response.js'
import { exchangeExternalAuthCode } from './external-auth.js'
import { seedDefaultPolicies } from './policy-seed.js'
import { createRefreshCookieTeamAdmission } from './refresh-cookie-team-admission.js'
import { hashRefreshToken } from './refresh-token-crypto.js'
import { createSessionTeamAdmission } from './session-team-admission.js'
import { createSessionIssuers } from './session-issuers.js'
import { ensureSystemAgentsForMember } from './system-agents-bootstrap.js'
import { bindOriginalUoaExchange } from './uoa-exchange-binding.js'
import { refreshUoaSession, UoaSessionRefreshError, type UoaSessionExchange, type UoaTeamSwitchTarget } from './uoa-session.js'

type Dependencies = Omit<TeamAdmissionDependencies<string>, 'resolveAuthority' | 'confirmLiveAuthority'>
const intentSchema = z.object({ intentId: z.string().uuid(), intentFence: z.string().regex(/^[0-9a-f]{64}$/),
  expiresAt: z.number().int().positive(), providerId: z.string().min(1).max(200), configUrl: z.string().url(),
  predecessorHash: z.string().regex(/^[0-9a-f]{64}$/), identity: z.object({ subject: z.string().min(1).max(200),
    organizationId: z.string().min(1).max(200), teamId: z.string().min(1).max(200),
    tokenVersion: z.number().int().nonnegative(),
  }).strict(), encrypted: z.object({ ciphertext: z.string().min(1).max(131072), iv: z.string().min(1).max(512),
    authTag: z.string().min(1).max(512),
  }).strict(),
}).strict()
const completionSchema = z.object({ source: TeamAuthorityRecordSchema,
  cookieExpiresAt: z.number().int().positive() }).strict()

/** Only an explicit target and its actual issuer exchange may advance this original SID. */
export const establishOriginalUoaTeamSwitch = async (input: {
  authSecret: string
  config: NessieConfig
  encryption: EncryptionKeyRingInput
  prisma: PrismaClient
  bearer: string
  rawCookie: string
  target: UoaTeamSwitchTarget
  recovery?: { provider: AuthProviderConfig; code: string; codeVerifier: string; redirectUri: string;
    theme?: Parameters<typeof exchangeExternalAuthCode>[1]['theme'] }
  locale?: UserPreferences['language']
  deps?: Dependencies
  onBootstrapError: (error: unknown) => void
}) => withoutTeamAuthority(async () => {
  const signedIn = await createSessionTeamAdmission(input.authSecret, input.deps)(input.bearer)
  const cookie = await createRefreshCookieTeamAdmission(input.authSecret, input.deps)(input.rawCookie)
  const original = signedIn.authority
  const a = original.scope, b = cookie.authority.scope
  if (signedIn.claims.providerType !== 'uoa' || !original.uoaIdentity
    || original.control.kind !== 'interactive_session' || a.authorityKind !== 'human_session'
    || a.principalKind !== 'user' || b.principalId !== a.principalId || b.subjectVersion !== a.subjectVersion
    || b.organizationId !== a.organizationId || b.teamId !== a.teamId
    || b.authorityRef !== a.authorityRef || b.authorityFence !== a.authorityFence
    || JSON.stringify(cookie.authority.uoaIdentity) !== JSON.stringify(original.uoaIdentity)) {
    throw new TeamScopeError('The presented cookie must belong to this original signed-in session.')
  }
  const intent = intentSchema.parse(await getAuthControl().beginTeamSwitch((await original.refresh()).control, {
    tokenHash: hashRefreshToken(input.rawCookie), target: input.target,
  }))
  const provider = input.config.auth.providers.find((candidate) => candidate.enabled && candidate.type === 'uoa'
    && candidate.providerId === intent.providerId)
  if (!provider || intent.providerId !== signedIn.claims.providerId
    || intent.identity.subject !== original.uoaIdentity.subject
    || intent.identity.organizationId !== original.uoaIdentity.organizationId
    || intent.identity.teamId !== original.uoaIdentity.teamId
    || intent.identity.tokenVersion !== original.uoaIdentity.tokenVersion
    || intent.expiresAt <= Date.now()
    || (input.recovery && input.recovery.provider.providerId !== provider.providerId)) {
    throw new TeamScopeError('The original Team-switch protocol changed.')
  }
  await original.refresh()
  let exchange: UoaSessionExchange | undefined
  if (input.recovery) {
    exchange = (await exchangeExternalAuthCode(provider, input.recovery, input.deps)).uoaSession
    if (!exchange) throw new TeamScopeError('An actual renewable issuer exchange is required.')
  } else {
    const opened = decryptWithKeyRing(toEncryptionKeyRing(input.encryption), 'uoa.refresh', intent.encrypted)
    if (hashRefreshToken(opened.plaintext) !== intent.predecessorHash) throw new TeamScopeError()
    try {
      exchange = await refreshUoaSession({ configUrl: intent.configUrl, expectedIdentity: intent.identity,
        refreshToken: opened.plaintext, teamSwitch: input.target, ...input.deps })
    } catch (error) {
      if (error instanceof UoaSessionRefreshError && error.definitive) {
        // A definitive issuer refusal retires only this retained source. A
        // target interaction requirement remains recoverable under its lease.
        try {
          const current = await original.refresh()
          await getAuthControl().revokeOwnSession(current.control, { sessionId: original.scope.authorityRef })
        } catch { /* An already retired or unavailable original source grants no mutation. */ }
      }
      throw error
    }
  }
  // The verifier retains the same original proof across target membership and
  // billing awaits. A changed subject is refused before stable binding writes.
  const verified = await bindOriginalUoaExchange({ exchange, provider, deps: input.deps,
    handoff: { original, target: Object.freeze({ ...input.target }), expiresAt: intent.expiresAt } })
  const rawToken = randomBytes(32).toString('base64url')
  const encrypted = encryptWithKeyRing(toEncryptionKeyRing(input.encryption), 'uoa.refresh', exchange.refreshToken)
  const completed = completionSchema.parse(await getAuthControl().consumeTeamSwitch(await verified.control(), {
    switchIntentId: intent.intentId, switchIntentFence: intent.intentFence,
    bindingIntentId: verified.binding.intentId, bindingIntentFence: verified.binding.intentFence,
    successorHash: hashRefreshToken(rawToken),
    expiresAt: new Date(Date.now() + input.config.auth.refreshTokenTtlSeconds * 1000).toISOString(),
    uoaEncrypted: { hash: hashRefreshToken(exchange.refreshToken), ciphertext: encrypted.ciphertext,
      iv: encrypted.iv, authTag: encrypted.authTag, configUrl: exchange.configUrl,
      expiresAt: new Date(verified.lifetime.refreshExpiresAt).toISOString() },
  }))
  const source = completed.source
  if (source.authorityRef !== a.authorityRef || BigInt(source.authorityFence) !== BigInt(a.authorityFence) + 1n
    || source.principalId !== a.principalId || source.subjectVersion !== a.subjectVersion
    || source.organizationId !== verified.binding.organizationId || source.teamId !== verified.binding.teamId
    || source.uoaSubject !== verified.identity.subject || source.uoaTokenVersion !== verified.identity.tokenVersion
    || source.externalOrganizationId !== input.target.organizationId || source.externalTeamId !== input.target.teamId
    || source.authorityKind !== 'human_session' || completed.cookieExpiresAt <= Date.now()) throw new TeamScopeError()
  const proof = Object.freeze({ source })
  const probes = createAuthControlAdmitter({ verify: async (presented) => {
    if (presented !== proof) throw new TeamScopeError()
    return { kind: 'session_probe', issuerId: 'nessie.session.v1', principalId: source.principalId,
      subjectVersion: source.subjectVersion, organizationId: source.organizationId, teamId: source.teamId,
      authorityRef: source.authorityRef, authorityFence: source.authorityFence,
      externalOrganizationId: source.externalOrganizationId, externalTeamId: source.externalTeamId,
      uoaSubject: source.uoaSubject, uoaTokenVersion: String(source.uoaTokenVersion),
      evidenceDigest: source.evidenceDigest, expiresAt: Math.min(Date.now() + 30_000, source.expiresAt) }
  } })
  const admission = createTeamSessionAdmitter<typeof proof>({ ...input.deps,
    settings: verified.settings, uoaConfigured: true,
    resolveAuthority: async (presented) => getAuthControl().inspectSession(await probes.admit(presented),
      { sessionId: source.authorityRef }),
  })
  const authority = await admission.authorize(proof)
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
    }).buildSessionForUser({ organizationId: source.organizationId, teamId: source.teamId, projectId: root.projectId,
      userId: source.principalId, sessionId: source.authorityRef, providerId: provider.providerId,
      providerType: 'uoa', roles: [], uoaIdentity: verified.identity })
    let localeWriteFailed = false
    if (input.locale) {
      try { await updateCurrentPersonalPreferences({ language: input.locale }) }
      catch { await freshTeamAuthority(); localeWriteFailed = true }
    }
    const me = await buildAdmittedMeResponse(input.prisma, session.claims, input.config, input.deps)
    const final = await freshTeamAuthority()
    if (JSON.stringify(session.claims.roles) !== JSON.stringify(final.organizationRole ? [final.organizationRole] : [])
      || JSON.stringify(me.user.roleIds) !== JSON.stringify(session.claims.roles)) throw new TeamScopeError()
    return { token: session.token, claims: session.claims, me,
      cookie: { rawToken, expiresAt: new Date(completed.cookieExpiresAt) },
      ...(localeWriteFailed ? { localeWriteFailed: true } : {}) }
  })
})
