import type { PrismaClient } from '@prisma/client'
import { getAuthControl, TeamScopeError } from '@nessie/db'
import { freshTeamAuthority, readCurrentPersonalSettings, TeamAdmissionError, withTeamAuthority } from '@nessie/runtime'
import type { MeMembership, MeResponse, UoaSessionIdentity } from '@nessie/schemas'
import { z } from 'zod'

import { loadUoaTeamDirectory, loadUserMemberships } from './auth.js'
import type { CredentialAdmissionDependencies } from './credential-team-admission.js'
import { createRefreshCookieTeamAdmission } from './refresh-cookie-team-admission.js'

export type SignedInContext = { organizationId: string; projectId: string; teamId: string }
export type SignedInScope =
  | { context: SignedInContext; identity: UoaSessionIdentity; kind: 'uoa'; uoaTeams: MeResponse['uoaTeams'] }
  | { context: SignedInContext; kind: 'local'; memberships: MeMembership[] }

export type PresentedSignInDependencies = {
  authSecret: string
  authAdmissionDependencies?: CredentialAdmissionDependencies
}
const protocolSchema = z.object({ providerId: z.string().min(1).max(200),
  providerType: z.enum(['uoa', 'local-bootstrap']) }).strict()
const localProfileSchema = z.object({ id: z.string().uuid(), email: z.string().email(),
  displayName: z.string().min(1), avatarUrl: z.string().nullable() }).passthrough()

/**
 * Read only the sign-in selected by this presented hash. Admission renews that
 * original human and Team; it never rotates the browser cookie or borrows a
 * different family/session from its stable person reference.
 */
export const readPresentedSignIn = async (
  prisma: PrismaClient, rawToken: string, dependencies: PresentedSignInDependencies,
) => {
  try {
    const admission = await createRefreshCookieTeamAdmission(dependencies.authSecret,
      dependencies.authAdmissionDependencies)(rawToken)
    return await withTeamAuthority(admission.authority, async () => {
      const original = await freshTeamAuthority()
      const scope = original.scope
      if (scope.authorityKind !== 'human_session' || scope.principalKind !== 'user') throw new TeamScopeError()
      const protocol = protocolSchema.parse(await getAuthControl().getDirectoryBinding(original.control,
        { purpose: 'own_session_protocol' }))
      if (Boolean(original.uoaIdentity) !== (protocol.providerType === 'uoa')) throw new TeamScopeError()
      const profile = original.uoaIdentity ? (await readCurrentPersonalSettings()).profile
        : localProfileSchema.parse(await getAuthControl().getLocalDirectoryProfile(
          (await freshTeamAuthority()).control, { purpose: 'own_local_profile' }))
      if (!original.uoaIdentity && 'id' in profile && profile.id !== scope.principalId) throw new TeamScopeError()
      const project = await prisma.project.findFirst({ where: { organizationId: scope.organizationId,
        teamId: scope.teamId, channelRoot: true, deletedAt: null }, select: { id: true } })
      if (!project) throw new TeamScopeError('The original Team home is unavailable.')
      const context = { organizationId: scope.organizationId, teamId: scope.teamId, projectId: project.id }
      const source: SignedInScope = original.uoaIdentity
        ? { context, identity: original.uoaIdentity, kind: 'uoa', uoaTeams: (await loadUoaTeamDirectory(prisma,
            scope.principalId, { identity: original.uoaIdentity, organizationId: scope.organizationId,
              providerType: protocol.providerType }, dependencies.authAdmissionDependencies)).uoaTeams }
        : { context, kind: 'local', memberships: await loadUserMemberships(prisma, scope.principalId) }
      await freshTeamAuthority()
      return { source, auth: protocol,
        recheck: () => withTeamAuthority(admission.authority, async () => { await freshTeamAuthority() }),
        user: { id: scope.principalId,
        email: profile.email, displayName: profile.displayName,
        ...('avatarUrl' in profile && profile.avatarUrl ? { avatarUrl: profile.avatarUrl } : {}),
      } }
    })
  } catch (error) {
    if (error instanceof TeamAdmissionError && error.code === 'AUTHORITY_REVOKED') return null
    throw error
  }
}
