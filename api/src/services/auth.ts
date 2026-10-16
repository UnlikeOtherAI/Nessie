import type { PrismaClient, User } from '@prisma/client'
import type { AuthProviderConfig, NessieConfig } from '@nessie/config'
import {
  parseOrganizationId,
  parseProjectId,
  parseTeamId,
  parseUserId,
  type AuthorizedActionContext,
  type AuthProviderResponseType,
  type MeMembership,
  type MeResponse,
} from '@nessie/schemas'
import type { SessionTokenClaims } from '../auth/session.js'
import type { AuthProviderDescriptor } from '../contracts/auth.js'
import {
  deriveUoaTeamDirectoryFromTeams,
  readUoaTeamDirectory,
} from './uoa-directory-cache.js'
import {
  refreshStaleUoaTeamDirectory,
  type UoaDirectoryRefreshDeps,
} from './uoa-directory-refresh.js'
import {
  uoaIdentityDirectory,
  type UoaIdentityDirectory,
} from './uoa-identity-directory.js'
import {
  UoaRosterIdentityError,
  UoaRosterRejectedError,
  UoaRosterUnavailableError,
} from './uoa-org-roster.js'

export const LOCAL_AUTH_PROVIDER_ID = 'local'

const LOCAL_AUTH_PROVIDER_LABEL = 'Email and password'

const UOA_DEFAULT_BASE_URL = 'https://authentication.unlikeotherai.com'

const resolveUoaBaseUrl = (): string =>
  (process.env.UOA_BASE_URL ?? UOA_DEFAULT_BASE_URL).replace(/\/$/, '')

// The public-facing URL of the authenticator behind a provider, shown in the
// profile. OIDC/custom carry it in config; UOA's lives in the UOA_BASE_URL env
// (with the same default the worker uses), not the per-provider config block.
const resolveProviderUrl = (provider: AuthProviderConfig): string | undefined => {
  if (provider.issuerUrl) {
    return provider.issuerUrl
  }
  if (provider.type === 'uoa') {
    return resolveUoaBaseUrl()
  }
  return undefined
}

const createLocalProvider = (): AuthProviderDescriptor => ({
  providerId: LOCAL_AUTH_PROVIDER_ID,
  type: 'local-bootstrap',
  label: LOCAL_AUTH_PROVIDER_LABEL,
  enabled: true,
  autoRedirect: false,
})

export const listAuthProviders = (config: NessieConfig): AuthProviderDescriptor[] => {
  const configuredProviders = config.auth.providers.map((provider) => ({
    providerId: provider.providerId,
    type: provider.type as AuthProviderResponseType,
    label: provider.label,
    enabled: provider.enabled,
    autoRedirect: provider.autoRedirect,
    url: resolveProviderUrl(provider),
  }))

  return config.mode === 'local' ? [createLocalProvider(), ...configuredProviders] : configuredProviders
}

export const resolveConfiguredAuthProvider = (
  config: NessieConfig,
  providerId: string,
): AuthProviderConfig | null =>
  config.auth.providers.find(
    (provider) => provider.providerId === providerId && provider.enabled,
  ) ?? null

export const createActorContextFromClaims = (
  claims: SessionTokenClaims,
): AuthorizedActionContext => ({
  actor: {
    actorType: 'user',
    actorId: parseUserId(claims.sub),
    roles: claims.roles,
  },
  tenant: {
    organizationId: parseOrganizationId(claims.org),
    projectId: parseProjectId(claims.proj),
    teamId: parseTeamId(claims.team),
  },
  actionContext: {
    requestId: crypto.randomUUID(),
    sessionId: claims.sid,
    pushRegistrationVersion: claims.pv ?? '0',
    ...(claims.uoaIdentity ? { uoaIdentity: claims.uoaIdentity } : {}),
  },
})

export const loadUserMemberships = async (
  prisma: PrismaClient,
  userId: string,
): Promise<MeMembership[]> => {
  // Three flat queries grouped in memory rather than a nested loop: this runs on
  // every /auth/me, and the previous shape issued one project query per
  // organisation plus one team query per project.
  const [orgMembers, projectMembers, teamMembers] = await Promise.all([
    prisma.organizationMember.findMany({
      where: { userId },
      include: { organization: { select: { id: true, name: true } } },
    }),
    prisma.projectMember.findMany({
      where: { userId, project: { deletedAt: null } },
      include: { project: { select: { id: true, name: true, organizationId: true } } },
    }),
    prisma.teamMember.findMany({
      where: { userId },
      include: {
        team: {
          select: {
            id: true,
            name: true,
            organizationWide: true,
            project: { select: { id: true, teamId: true } },
            projects: { select: { id: true } },
          },
        },
      },
    }),
  ])

  type MeTeam = MeMembership['projects'][number]['teams'][number]
  const teamsByProject = new Map<string, MeTeam[]>()
  for (const tm of teamMembers) {
    // Canonical ownership wins. The old FK is only a transition reader for
    // records the audited backfill has not yet assigned.
    const projectIds = [
      ...tm.team.projects.map((project) => project.id),
      ...(tm.team.project.teamId ? [] : [tm.team.project.id]),
    ]
    for (const projectId of projectIds) {
      const list = teamsByProject.get(projectId) ?? []
      list.push({
        teamId: parseTeamId(tm.team.id),
        teamName: tm.team.name,
        ...(tm.team.organizationWide ? { organizationWide: true } : {}),
      })
      teamsByProject.set(projectId, list)
    }
  }

  const projectsByOrganization = new Map<string, MeMembership['projects']>()
  for (const pm of projectMembers) {
    const list = projectsByOrganization.get(pm.project.organizationId) ?? []
    list.push({
      projectId: parseProjectId(pm.project.id),
      projectName: pm.project.name,
      teams: teamsByProject.get(pm.projectId) ?? [],
    })
    projectsByOrganization.set(pm.project.organizationId, list)
  }

  return orgMembers.map((om) => ({
    organizationId: parseOrganizationId(om.organization.id),
    organizationName: om.organization.name,
    role: om.role,
    projects: projectsByOrganization.get(om.organizationId) ?? [],
  }))
}

const parseHttpUrl = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined
  try {
    const url = new URL(value.trim())
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
      ? url.toString()
      : undefined
  } catch {
    return undefined
  }
}

const uoaTeamAvatarImageUrl = (teamId: string, value: unknown): string | undefined => {
  const supplied = parseHttpUrl(value)
  const fallbackBase = supplied ? undefined : parseHttpUrl(resolveUoaBaseUrl())
  if (!supplied && !fallbackBase) return undefined

  const url = new URL(
    supplied ?? `/teams/${encodeURIComponent(teamId)}/avatar`,
    fallbackBase,
  )
  // This supported UOA image parameter gives sessions created before avatar URLs were added a
  // deterministic URL and avoids reusing a browser-cached pre-embedding-policy response.
  url.searchParams.set('size', '128')
  return url.toString()
}

const uoaTeamDirectoryFromEntries = (
  entries: readonly unknown[],
  activeTeamId: string | undefined,
): MeResponse['uoaTeams'] => {
  const teams = entries.flatMap((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return []
    const values = entry as Record<string, unknown>
    const organizationId = typeof values.organizationId === 'string' ? values.organizationId.trim() : ''
    const teamId = typeof values.teamId === 'string' ? values.teamId.trim() : ''
    const label = typeof values.label === 'string' ? values.label.trim() : ''
    const orgName = typeof values.orgName === 'string' ? values.orgName.trim() : ''
    const teamSlug = typeof values.teamSlug === 'string' ? values.teamSlug.trim() : ''
    const orgSlug = typeof values.orgSlug === 'string' ? values.orgSlug.trim() : ''
    if (!organizationId || !teamId || !label) return []
    const avatarImageUrl = uoaTeamAvatarImageUrl(teamId, values.avatarImageUrl)
    return [{
      organizationId,
      teamId,
      ...(avatarImageUrl ? { avatarImageUrl } : {}),
      label,
      ...(orgName ? { orgName } : {}),
      ...(teamSlug ? { teamSlug } : {}),
      ...(orgSlug ? { orgSlug } : {}),
      active: teamId === activeTeamId,
    }]
  })
  return teams.length > 0 ? teams : undefined
}

// UOA's directory identifies teams with the external team id used for
// login. The avatar relay intentionally accepts only a local Team id and checks
// a live TeamMember row, so add that id only for teams this person can
// already reach in Nessie. This keeps every picker image entitlement-scoped.
const addLocalTeamAvatarIds = async (
  prisma: PrismaClient,
  userId: string,
  teams: NonNullable<MeResponse['uoaTeams']>,
): Promise<MeResponse['uoaTeams']> => {
  const externalTeamIds = [...new Set(teams.map((team) => team.teamId))]
  const reachableTeams = await prisma.team.findMany({
    where: {
      externalTeamId: { in: externalTeamIds },
      members: { some: { userId } },
    },
    select: {
      externalOrgId: true,
      externalTeamId: true,
      id: true,
      project: { select: { organization: { select: { name: true } } } },
    },
  })
  const localTeams = new Map(
    reachableTeams.flatMap((team) => team.externalOrgId && team.externalTeamId
      ? [[`${team.externalOrgId}:${team.externalTeamId}`, {
          avatarTeamId: parseTeamId(team.id),
          orgName: team.project.organization.name,
        }] as const]
      : []),
  )

  return teams.map((team) => {
    const localTeam = localTeams.get(`${team.organizationId}:${team.teamId}`)
    if (!localTeam) return team
    return {
      ...team,
      avatarTeamId: localTeam.avatarTeamId,
      ...(team.orgName ? {} : { orgName: localTeam.orgName }),
    }
  })
}

// UOA owns the directory, so Nessie holds it only in the bounded in-memory
// cache written at login and at every UOA token rotation. A cold cache (fresh
// process, or another replica that has not rotated this session yet) degrades
// to the local Team → UOA team mapping rather than to nothing, so the
// switcher keeps working until the next rotation restores the real thing.
//
// Logins and rotations are not the only moments the directory changes, though,
// and they can be half an hour apart: an invitation created for someone already
// signed in, or a membership accepted out of band through a mail link, used to
// stay invisible for the whole TTL. So a copy older than `DIRECTORY_FRESH_MS`
// is re-read from UOA here before it is served, and the cached copy is served
// whenever that read fails. The upstream cost is bounded twice over: one
// in-flight read per user collapses overlapping calls, and an attempt cooldown
// of the same 60 s bounds sequential ones — so a stale copy plus an unreachable
// UOA costs one timed-out request a minute, not one per call. A 401/403 stops
// attempts until a login or rotation (`services/uoa-directory-refresh.ts`).
//
// Shared by `/api/auth/me` and the public landing's team list
// (`services/landing-teams.ts`), which has no access token and so passes the
// same three facts read from the refresh session instead of from claims.
export const loadUoaTeamDirectory = async (
  prisma: PrismaClient,
  userId: string,
  session: {
    providerType: string
    /** The local organisation of the session's active team. */
    organizationId: string
    identity: SessionTokenClaims['uoaIdentity']
  },
  deps: UoaDirectoryRefreshDeps,
): Promise<{
  uoaPendingInvites: MeResponse['uoaPendingInvites']
  uoaTeams: MeResponse['uoaTeams']
}> => {
  if (session.providerType !== 'uoa') {
    return { uoaPendingInvites: undefined, uoaTeams: undefined }
  }
  try {
    await refreshStaleUoaTeamDirectory(prisma, {
      identity: session.identity,
      organizationId: session.organizationId,
      userId,
    }, deps)
  } catch (error) {
    // Freshness is an improvement on the cached answer, never a precondition
    // for it. `/api/auth/me` is the call every screen depends on.
    console.warn('[uoa] directory freshness refresh failed', error)
  }
  const directory = readUoaTeamDirectory(userId)
    ?? await deriveUoaTeamDirectoryFromTeams(prisma, userId)
  const teams = uoaTeamDirectoryFromEntries(
    directory.entries,
    session.identity?.teamId,
  )
  return {
    uoaPendingInvites: directory.pendingInvites,
    uoaTeams: teams
      ? await addLocalTeamAvatarIds(prisma, userId, teams)
      : undefined,
  }
}

export const buildMeResponse = async (
  prisma: PrismaClient,
  user: User,
  claims: SessionTokenClaims,
  config: NessieConfig,
  // Only the UOA freshness read travels through here, and only so a test can
  // pin the upstream it would otherwise reach. Production passes nothing.
  uoaDirectoryRefreshDeps: UoaDirectoryRefreshDeps = {},
  identityDirectory: UoaIdentityDirectory = uoaIdentityDirectory,
): Promise<MeResponse> => {
  const externalOrg = claims.providerType === 'uoa'
    ? await prisma.organization.findUnique({
        where: { id: claims.org },
        select: { externalOrgId: true },
      })
    : null
  let currentProfile: { avatarUrl?: string; displayName: string | null; email: string } | null = null
  if (claims.providerType === 'uoa') {
    const identity = claims.uoaIdentity
    if (identity && externalOrg?.externalOrgId) {
      try {
        const directory = await identityDirectory.list({
          externalOrgId: externalOrg.externalOrgId,
          identity,
        })
        const member = directory.find((entry) => entry.uoaSub === identity.subject)
        if (member?.status === 'ACTIVE' && member.email) {
          currentProfile = {
            ...(member.avatarImageUrl ? { avatarUrl: member.avatarImageUrl } : {}),
            displayName: member.displayName ?? null,
            email: member.email,
          }
        }
      } catch (error) {
        // Profile is display data, never an admission dependency. A failed
        // read renders neutrally; it never revives the durable local copy.
        if (
          !(error instanceof UoaRosterUnavailableError)
          && !(error instanceof UoaRosterRejectedError)
          && !(error instanceof UoaRosterIdentityError)
        ) throw error
      }
    }
  }

  const [memberships, uoaDirectory] = await Promise.all([
    loadUserMemberships(prisma, user.id),
    loadUoaTeamDirectory(prisma, user.id, {
      identity: claims.uoaIdentity,
      organizationId: parseOrganizationId(claims.org),
      providerType: claims.providerType,
    }, uoaDirectoryRefreshDeps),
  ])

  // Surface the live per-org role for the active context org so the admin's
  // client-side gating matches the server's now-authoritative role check
  // (authenticateRequest re-resolves actor.roles from the same membership): a
  // demoted owner immediately loses owner-only UI instead of seeing buttons that
  // 403. Fall back to the token claim for actors with no membership in this org.
  const activeOrgId = parseOrganizationId(claims.org)
  const activeRole = claims.providerType === 'uoa'
    ? undefined
    : memberships.find((membership) => membership.organizationId === activeOrgId)?.role

  // A session standing in an organisation-wide team keeps the UOA credential
  // of the person's own team, so the directory's "active" row is not the team
  // the session is in. Mark the organisation-wide team instead — when UOA
  // lists it at all (its creator) — and nothing else.
  const sessionTeamId = parseTeamId(claims.team)
  const inOrganizationWideTeam = memberships.some((membership) => membership.projects.some(
    (project) => project.teams.some((team) => team.teamId === sessionTeamId && team.organizationWide),
  ))
  const uoaTeams = inOrganizationWideTeam
    ? uoaDirectory.uoaTeams?.map((team) => ({ ...team, active: team.avatarTeamId === sessionTeamId }))
    : uoaDirectory.uoaTeams

  const preferences = user.preferences
    ? { ...(user.preferences as Record<string, unknown>) }
    : undefined
  if (claims.providerType === 'uoa' && preferences) {
    if (Object.hasOwn(preferences, 'language')) {
      await prisma.$executeRaw`
        UPDATE "users"
        SET "preferences" = "preferences" - 'language', "updated_at" = NOW()
        WHERE "id" = ${user.id}::uuid
          AND jsonb_typeof("preferences") = 'object'
          AND "preferences" ? 'language'
      `
    }
    delete preferences.language
  }
  return {
    user: {
      id: parseUserId(user.id),
      email: currentProfile?.email ?? (claims.providerType === 'uoa' ? null : user.email),
      displayName: currentProfile?.displayName ?? (claims.providerType === 'uoa' ? null : user.displayName),
      avatarUrl: currentProfile?.avatarUrl ?? (claims.providerType === 'uoa' ? undefined : user.avatarUrl ?? undefined),
      avatarAttachmentId: claims.providerType === 'uoa' ? undefined : user.avatarAttachmentId ?? undefined,
      pronouns: claims.providerType === 'uoa' ? undefined : user.pronouns ?? undefined,
      roleIds: activeRole ? [activeRole] : claims.roles,
      superAdmin: user.superAdmin,
      preferences,
    },
    session: {
      sessionId: claims.sid,
      issuedAt: new Date(claims.iat * 1000).toISOString(),
      expiresAt: new Date(claims.exp * 1000).toISOString(),
    },
    context: {
      organizationId: parseOrganizationId(claims.org),
      projectId: parseProjectId(claims.proj),
      teamId: parseTeamId(claims.team),
      channelId: null,
      bootstrapMode: false,
    },
    auth: {
      providerId: claims.providerId,
      providerType: claims.providerType,
      autoRedirectToSso: config.auth.autoRedirectToSso,
    },
    features: { automaticMembership: config.automaticMembership.enabled },
    memberships,
    ...(uoaTeams
      ? { uoaTeams }
      : {}),
    ...(uoaDirectory.uoaPendingInvites !== undefined
      ? { uoaPendingInvites: uoaDirectory.uoaPendingInvites }
      : {}),
  }
}
