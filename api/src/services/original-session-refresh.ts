import type { NessieConfig } from '@nessie/config'
import { getAuthControl, TeamScopeError } from '@nessie/db'
import { freshTeamAuthority, TeamAdmissionError, UoaRelyingSessionError,
  updateCurrentPersonalPreferences, withTeamAuthority, type TeamAdmissionDependencies } from '@nessie/runtime'
import type { UserPreferences } from '@nessie/schemas'
import { ensureSharedChannelRootInTransaction } from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'

import { buildAdmittedMeResponse } from './admitted-me-response.js'
import { localPasswordAuthEnabled } from './auth.js'
import type { RefreshCookieAdmission } from './refresh-cookie-team-admission.js'
import { createSessionIssuers } from './session-issuers.js'

const protocolSchema = z.object({ providerId: z.string().min(1).max(200),
  providerType: z.enum(['uoa', 'local-bootstrap']) }).strict()
type Dependencies = Omit<TeamAdmissionDependencies<string>, 'resolveAuthority' | 'confirmLiveAuthority'>

export class OriginalSessionRefreshError extends Error {
  constructor(public readonly code: 'REFRESH_REAUTH_REQUIRED' | 'SSO_REFRESH_UNAVAILABLE') {
    super('The original signed-in session could not be renewed.')
    this.name = 'OriginalSessionRefreshError'
  }
}

/** A refresh retains this presented cookie's original SID, generation and Team across every await. */
export const refreshOriginalSession = async (input: {
  admission: RefreshCookieAdmission
  authSecret: string
  config: NessieConfig
  prisma: PrismaClient
  locale?: UserPreferences['language']
  deps?: Dependencies
}) => withTeamAuthority(input.admission.authority, async () => {
  try {
    const original = await freshTeamAuthority()
    const scope = original.scope
    if (scope.authorityKind !== 'human_session' || scope.principalKind !== 'user'
      || original.control.kind !== 'interactive_session') throw new TeamScopeError()
    const protocol = protocolSchema.parse(await getAuthControl().getDirectoryBinding(original.control,
      { purpose: 'own_session_protocol' }))
    if (Boolean(original.uoaIdentity) !== (protocol.providerType === 'uoa')
      || (protocol.providerType !== 'uoa' && !localPasswordAuthEnabled(input.config))
      || (protocol.providerType === 'uoa' && !input.config.auth.providers.some((provider) =>
        provider.enabled && provider.type === 'uoa' && provider.providerId === protocol.providerId))) {
      throw new OriginalSessionRefreshError('REFRESH_REAUTH_REQUIRED')
    }
    await input.admission.prepare()
    const root = await input.prisma.$transaction((tx) =>
      ensureSharedChannelRootInTransaction(tx, scope.organizationId))
    let localeWriteFailed = false
    if (input.locale) {
      try { await updateCurrentPersonalPreferences({ language: input.locale }) }
      catch (error) {
        // A preferences outage is reported truthfully. Loss of the issuer or
        // original source remains an authentication failure.
        if (error instanceof UoaRelyingSessionError && error.definitive) throw error
        await freshTeamAuthority()
        localeWriteFailed = true
      }
    }
    const session = await createSessionIssuers({ prisma: input.prisma, authSecret: input.authSecret,
      tokenTtlSeconds: input.config.auth.tokenTtlSeconds, defaultProviderType: 'local-bootstrap',
    }).buildSessionForUser({ organizationId: scope.organizationId, projectId: root.projectId, teamId: scope.teamId,
      userId: scope.principalId, sessionId: scope.authorityRef, providerId: protocol.providerId,
      providerType: protocol.providerType, roles: [],
      ...(original.uoaIdentity ? { uoaIdentity: original.uoaIdentity } : {}),
    })
    // In UOA mode this renews the encrypted, exact original family through its
    // independently consumed issuer receipt before reading live own settings.
    const me = await buildAdmittedMeResponse(input.prisma, session.claims, input.config, input.deps)
    const cookie = await input.admission.consume()
    const final = await freshTeamAuthority()
    if (final.scope.authorityRef !== scope.authorityRef || final.scope.authorityFence !== scope.authorityFence
      || final.scope.teamId !== scope.teamId || final.scope.organizationId !== scope.organizationId
      || final.scope.principalId !== scope.principalId
      || JSON.stringify(session.claims.roles) !== JSON.stringify(final.organizationRole ? [final.organizationRole] : [])
      || JSON.stringify(me.user.roleIds) !== JSON.stringify(session.claims.roles)) throw new TeamScopeError()
    return { token: session.token, claims: session.claims, me, cookie,
      ...(localeWriteFailed ? { localeWriteFailed: true } : {}) }
  } catch (error) {
    if (error instanceof OriginalSessionRefreshError) throw error
    if (error instanceof UoaRelyingSessionError && error.definitive) {
      // Retire only the same genuine original SID; no replacement session or
      // selected family is resolved from the stable person reference.
      try {
        const original = await freshTeamAuthority()
        await getAuthControl().revokeOwnSession(original.control, { sessionId: original.scope.authorityRef })
      } catch { /* A source already retired or unavailable grants no mutation. */ }
      throw new OriginalSessionRefreshError('REFRESH_REAUTH_REQUIRED')
    }
    try { await freshTeamAuthority() }
    catch (sourceError) {
      if (sourceError instanceof TeamAdmissionError && sourceError.code === 'AUTHORITY_REVOKED') {
        throw new OriginalSessionRefreshError('REFRESH_REAUTH_REQUIRED')
      }
    }
    // An unavailable issuer, short-lived family lease or database outage does
    // not prove that another account or a successor cookie should be cleared.
    throw new OriginalSessionRefreshError('SSO_REFRESH_UNAVAILABLE')
  }
})
