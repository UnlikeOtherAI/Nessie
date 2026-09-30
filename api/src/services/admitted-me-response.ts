import type { NessieConfig } from '@nessie/config'
import { getAuthControl, TeamScopeError } from '@nessie/db'
import {
  freshTeamAuthority,
  loadUoaDelegatedIdentitySettings,
  readCurrentPersonalSettings,
  readCurrentTeamDescriptor,
  readUoaOrgMe,
  type TeamAdmissionDependencies,
} from '@nessie/runtime'
import { isAdminRole, MeResponseSchema, parseTeamId, UserPreferencesSchema, type MeResponse } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'

import type { SessionTokenClaims } from '../auth/session.js'
import { parseUoaTeamDirectoryPayload } from './uoa-team-directory.js'

type Dependencies = Omit<TeamAdmissionDependencies<string>, 'resolveAuthority' | 'confirmLiveAuthority'>
const localProfile = z.object({
  id: z.string().uuid(), email: z.string().email(), displayName: z.string().min(1),
  preferences: UserPreferencesSchema, avatarUrl: z.string().url().nullable(),
  avatarAttachmentId: z.string().uuid().nullable(), pronouns: z.string().nullable(),
}).strict()

/** Profile and identity directory are live UOA data; product lists use only the original real Team. */
export const buildAdmittedMeResponse = async (
  prisma: PrismaClient,
  claims: SessionTokenClaims,
  config: NessieConfig,
  deps: Dependencies = {},
): Promise<MeResponse> => {
  const original = await freshTeamAuthority()
  const scope = original.scope
  if (scope.authorityKind !== 'human_session' || scope.principalKind !== 'user'
    || scope.principalId !== claims.sub || scope.authorityRef !== claims.sid
    || scope.authorityFence !== claims.sg || scope.organizationId !== claims.org || scope.teamId !== claims.team) {
    throw new TeamScopeError('The original signed-in selection is required.')
  }
  const profile = original.uoaIdentity ? await readCurrentPersonalSettings()
    : { profile: localProfile.parse(await getAuthControl().getLocalDirectoryProfile(original.control,
      { purpose: 'own_local_profile' })), preferences: undefined }
  let uoaTeams: MeResponse['uoaTeams']
  let uoaPendingInvites: MeResponse['uoaPendingInvites']
  let organizationName: string | undefined
  let teamName: string
  if (original.uoaIdentity) {
    const settings = deps.settings === undefined ? loadUoaDelegatedIdentitySettings() : deps.settings
    if (!settings) throw new TeamScopeError('UnlikeOtherAI identity is unavailable.')
    const directory = parseUoaTeamDirectoryPayload(await readUoaOrgMe(settings, original.uoaIdentity, deps),
      settings.authBaseUrl)
    await freshTeamAuthority()
    if (!directory) throw new TeamScopeError('The live signed-in directory is unavailable.')
    const active = directory.entries.find((row) => row.organizationId === original.uoaIdentity?.organizationId
      && row.teamId === original.uoaIdentity?.teamId)
    if (!active) throw new TeamScopeError('The original Team is no longer in the signed-in directory.')
    teamName = active.label
    organizationName = active.orgName
    uoaTeams = directory.entries.map((row) => ({ ...row,
      active: row.organizationId === active.organizationId && row.teamId === active.teamId,
      ...(row.organizationId === active.organizationId && row.teamId === active.teamId
        ? { avatarTeamId: parseTeamId(scope.teamId) } : {}),
    }))
    uoaPendingInvites = directory.pendingInvites
  } else {
    teamName = (await readCurrentTeamDescriptor(deps)).name
  }
  const current = await freshTeamAuthority()
  const [platform, projects] = await Promise.all([
    getAuthControl().getSuperAdmin(current.control, {}),
    prisma.project.findMany({ where: { organizationId: scope.organizationId, teamId: scope.teamId,
      channelRoot: false, deletedAt: null,
      ...(!isAdminRole(current.organizationRole) ? { OR: [
        { visibility: 'public' }, { members: { some: { userId: scope.principalId } } },
      ] } : {}),
    }, select: { id: true, name: true }, orderBy: { createdAt: 'asc' } }),
  ])
  const final = await freshTeamAuthority()
  if (!final.organizationRole || final.organizationRole !== current.organizationRole) {
    throw new TeamScopeError('The original management role changed while reading the profile.')
  }
  const local = original.uoaIdentity ? undefined : localProfile.parse(profile.profile)
  if (local && local.id !== scope.principalId) throw new TeamScopeError('The original local profile is required.')
  return MeResponseSchema.parse({
    user: { id: scope.principalId, email: profile.profile.email, displayName: profile.profile.displayName,
      roleIds: final.organizationRole ? [final.organizationRole] : [],
      superAdmin: z.object({ superAdmin: z.boolean() }).strict().parse(platform).superAdmin,
      preferences: profile.preferences ?? local?.preferences,
      ...(local?.avatarUrl ? { avatarUrl: local.avatarUrl } : {}),
      ...(local?.avatarAttachmentId ? { avatarAttachmentId: local.avatarAttachmentId } : {}),
      ...(local?.pronouns ? { pronouns: local.pronouns } : {}),
    },
    session: { sessionId: claims.sid, issuedAt: new Date(claims.iat * 1000).toISOString(),
      expiresAt: new Date(claims.exp * 1000).toISOString() },
    context: { organizationId: scope.organizationId, projectId: claims.proj, teamId: scope.teamId,
      channelId: null, bootstrapMode: false },
    auth: { providerId: claims.providerId, providerType: claims.providerType,
      autoRedirectToSso: config.auth.autoRedirectToSso },
    features: { automaticMembership: config.automaticMembership.enabled },
    memberships: [{ organizationId: scope.organizationId, organizationName,
      role: final.organizationRole, projects: projects.map((project) => ({
        projectId: project.id, projectName: project.name, teams: [{ teamId: scope.teamId, teamName }],
      })),
    }],
    ...(uoaTeams ? { uoaTeams } : {}), ...(uoaPendingInvites !== undefined ? { uoaPendingInvites } : {}),
  })
}
