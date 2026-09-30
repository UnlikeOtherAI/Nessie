import { createHash, randomBytes, randomUUID } from 'node:crypto'

import type { AuthProviderConfig, NessieConfig } from '@nessie/config'
import { createAuthControlAdmitter, getAuthControl, TeamScopeError } from '@nessie/db'
import { createTeamSessionAdmitter, freshTeamAuthority, loadUoaDelegatedIdentitySettings,
  readUoaOrgMe, TeamAuthorityRecordSchema, updateCurrentPersonalPreferences, withTeamAuthority,
  type EncryptionKeyRingInput, type TeamAdmissionDependencies } from '@nessie/runtime'
import { isAdminRole, type UserPreferences } from '@nessie/schemas'
import { ensureSharedChannelRootInTransaction } from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'

import { buildAdmittedMeResponse } from './admitted-me-response.js'
import { exchangeExternalAuthCode } from './external-auth.js'
import { resolveExternalTeamSelection } from './identity-display.js'
import { seedDefaultPolicies } from './policy-seed.js'
import { issueAdmittedRefreshCookie } from './refresh-cookie-team-admission.js'
import { createSessionIssuers } from './session-issuers.js'
import { ensureSystemAgentsForMember } from './system-agents-bootstrap.js'
import { confirmUoaDirectServiceAccess } from './uoa-billing-client.js'
import { verifiedUoaExchangeLifetime } from './uoa-session.js'

type Dependencies = Omit<TeamAdmissionDependencies<string>, 'resolveAuthority' | 'confirmLiveAuthority'>
const bindingSchema = z.object({ userId: z.string().uuid(), subjectVersion: z.string().regex(/^\d+$/),
  organizationId: z.string().uuid(), teamId: z.string().uuid(), intentId: z.string().uuid(),
  intentFence: z.string().regex(/^[0-9a-f]{64}$/) }).strict()
const liveSchema = z.object({ org: z.object({ org_id: z.string(), teams: z.array(z.string()),
  org_role: z.enum(['owner', 'admin', 'member', 'lead']),
  team_roles: z.record(z.enum(['owner', 'admin', 'member', 'lead'])),
}).passthrough() }).passthrough()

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
  const settings = input.deps?.settings === undefined ? loadUoaDelegatedIdentitySettings() : input.deps.settings
  if (!settings) throw new TeamScopeError('The confidential UnlikeOtherAI configuration is required.')
  const exchanged = await exchangeExternalAuthCode(input.provider, {
    code: input.code, codeVerifier: input.codeVerifier, redirectUri: input.redirectUri, theme: input.theme,
  }, input.deps)
  const exchange = exchanged.uoaSession
  if (!exchange) throw new TeamScopeError('The original renewable UnlikeOtherAI exchange is required.')
  const lifetime = verifiedUoaExchangeLifetime(exchange)
  const target = resolveExternalTeamSelection(exchange.identity.team)
  if (!target.organizationId || !target.teamId) throw new TeamScopeError()
  const identity = Object.freeze({ subject: exchange.identity.externalSubject,
    organizationId: target.organizationId, teamId: target.teamId, tokenVersion: exchange.identity.uoaTokenVersion })
  const verifyOriginalExchange = async () => {
    if (verifiedUoaExchangeLifetime(exchange) !== lifetime || lifetime.accessExpiresAt <= Date.now()) {
      throw new TeamScopeError('The original issuer exchange expired.')
    }
    const live = liveSchema.parse(await readUoaOrgMe(settings, identity, input.deps))
    if (live.org.org_id !== identity.organizationId || !live.org.teams.includes(identity.teamId)
      || !live.org.team_roles[identity.teamId]
      || lifetime.accessExpiresAt <= Date.now()) throw new TeamScopeError('The original issuer Team is unavailable.')
    return live.org.org_role === 'lead' ? 'admin' : live.org.org_role
  }
  // Billing is an upstream product-access decision, after original live membership
  // and before any local binding. No saved account link supplies this subject.
  await verifyOriginalExchange()
  await confirmUoaDirectServiceAccess({ organizationId: identity.organizationId, teamId: identity.teamId,
    tokenVersion: identity.tokenVersion, userId: identity.subject }, input.deps)
  const intent = Object.freeze({ id: randomUUID(), fence: randomBytes(32).toString('hex') })
  const controls = createAuthControlAdmitter({ verify: async (proof) => {
    if (proof !== intent) throw new TeamScopeError('The private issuer intent is required.')
    const role = await verifyOriginalExchange()
    return { kind: 'verified_uoa_binding', issuerId: 'nessie.uoa.exchange.v1',
      authorityRef: intent.id, authorityFence: intent.fence,
      externalOrganizationId: identity.organizationId, externalTeamId: identity.teamId,
      uoaSubject: identity.subject, uoaTokenVersion: String(identity.tokenVersion), uoaOrganizationRole: role,
      evidenceDigest: createHash('sha256').update(exchange.accessToken).digest('hex'),
      expiresAt: Math.min(Date.now() + 30_000, lifetime.accessExpiresAt) }
  } })
  const auth = getAuthControl()
  const bound = bindingSchema.parse(await auth.bindVerifiedTeam(await controls.admit(intent), {
    providerId: input.provider.providerId, issuerExpiresAt: new Date(lifetime.refreshExpiresAt).toISOString(),
  }))
  if (bound.intentId !== intent.id || bound.intentFence !== intent.fence) throw new TeamScopeError()
  const source = TeamAuthorityRecordSchema.parse(await auth.issueScopedSession(await controls.admit(intent), {
    intentId: intent.id, intentFence: intent.fence, userAgent: (input.userAgent ?? '').slice(0, 512),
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
    return { kind: 'session_probe', issuerId: 'nessie.session.v1', principalId: source.principalId,
      subjectVersion: source.subjectVersion, organizationId: source.organizationId, teamId: source.teamId,
      authorityRef: source.authorityRef, authorityFence: source.authorityFence,
      externalOrganizationId: source.externalOrganizationId, externalTeamId: source.externalTeamId,
      uoaSubject: source.uoaSubject, uoaTokenVersion: String(source.uoaTokenVersion),
      evidenceDigest: source.evidenceDigest, expiresAt: Math.min(Date.now() + 30_000, source.expiresAt) }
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
        expiresAt: new Date(lifetime.refreshExpiresAt) } })
    let localeWriteFailed = false
    if (input.locale) {
      try { await updateCurrentPersonalPreferences({ language: input.locale }) }
      catch { localeWriteFailed = true }
    }
    const me = await buildAdmittedMeResponse(input.prisma, session.claims, input.config, input.deps)
    await freshTeamAuthority()
    return { token: session.token, claims: session.claims, me, cookie,
      ...(localeWriteFailed ? { localeWriteFailed: true } : {}) }
  })
}
