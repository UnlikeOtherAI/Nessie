import { isTeamGuest, readTeamSectionPolicy } from '@nessie/db'
import { authorizeUoaRequest } from './uoa-request-authorization.js'
import { UoaSessionAdmissionError } from './uoa-session-admission.js'
import { guestSessionProject } from './guest-setup.js'
import type { PrismaClient, User } from '@prisma/client'
import type { AuthProviderConfig, NessieConfig } from '@nessie/config'
import { readMemberSupervision, readTeamInterface, readTeamInterfaces, readUoaTeamInterfaces } from '@nessie/team-admin'
import {
  allowedTeamSections, parseOrganizationId,
  parseProjectId,
  parseTeamId,
  parseUserId,
  type AuthorizedActionContext,
  type AuthProviderResponseType,
  type MeMembership,
  type MeResponse,
  DEFAULT_TEAM_INTERFACE,
} from '@nessie/schemas'
import { readCurrentUoaSelfProfile } from './uoa-self-profile.js'
import type { UoaTeamDirectoryEntry } from './uoa-team-directory.js'
import { resolveUoaBaseUrl } from './uoa-base-url.js'
import { isUoaConfigured, loadUoaSettings, uoaTeamSignIn } from './uoa-auth.js'
import type { SessionTokenClaims } from '../auth/session.js'
import type { AuthProviderDescriptor } from '../contracts/auth.js'
import { requestAdmissionFactsOf } from './request-admission-cache.js'
import {
  readCurrentUoaTeamDirectory,
  type UoaDirectoryRefreshDeps,
} from './uoa-directory-refresh.js'

export const LOCAL_AUTH_PROVIDER_ID = 'local'

const LOCAL_AUTH_PROVIDER_LABEL = 'Email and password'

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

const advertisedTeamSignIn = (provider: AuthProviderConfig): AuthProviderDescriptor['teamSignIn'] => {
  if (provider.type !== 'uoa' || !isUoaConfigured()) return undefined
  const teamSignIn = uoaTeamSignIn(loadUoaSettings())
  return teamSignIn ? { redirectUri: teamSignIn.redirectUrl, cookieDomain: teamSignIn.baseDomain } : undefined
}

export const listAuthProviders = (config: NessieConfig): AuthProviderDescriptor[] => {
  const configuredProviders = config.auth.providers.map((provider) => {
    const teamSignIn = advertisedTeamSignIn(provider)
    return {
      providerId: provider.providerId,
      type: provider.type as AuthProviderResponseType,
      label: provider.label,
      enabled: provider.enabled,
      autoRedirect: provider.autoRedirect,
      url: resolveProviderUrl(provider),
      ...(teamSignIn ? { teamSignIn } : {}),
    }
  })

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

const loadUserMembershipsWithInterfaces = async (
  prisma: PrismaClient,
  userId: string,
  extraInterfaceTeamIds: readonly string[] = [],
): Promise<{ memberships: MeMembership[]; interfaces: Map<string, MeResponse['context']['teamInterface']> }> => {
  // Three flat queries grouped in memory rather than a nested loop: this runs on
  // every /auth/me, and the previous shape issued one project query per
  // organisation plus one team query per project.
  const [orgMembers, projectMembers, teamMembers] = await Promise.all([
    prisma.organizationMember.findMany({
      where: { userId, role: { not: null }, deactivatedAt: null,
        organization: { externalOrgId: null }, user: { uoaSub: null } },
      include: { organization: { select: { id: true, name: true } } },
    }),
    prisma.projectMember.findMany({
      where: { userId, project: { deletedAt: null, organization: { externalOrgId: null } },
        user: { uoaSub: null } },
      include: { project: { select: { id: true, name: true, organizationId: true } } },
    }),
    prisma.teamMember.findMany({
      where: { userId, team: { externalTeamId: null, project: { organization: { externalOrgId: null } } },
        user: { uoaSub: null } },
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
  const interfaces = await readTeamInterfaces(prisma, [
    ...teamMembers.map((tm) => tm.team.id),
    ...extraInterfaceTeamIds,
  ])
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
        ...(tm.team.name ? { teamName: tm.team.name } : {}),
        ...(tm.team.organizationWide ? { organizationWide: true } : {}),
        interface: interfaces.get(tm.team.id) ?? DEFAULT_TEAM_INTERFACE,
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

  return {
    interfaces,
    memberships: orgMembers.flatMap((om) => om.role ? [{
      organizationId: parseOrganizationId(om.organization.id),
      ...(om.organization.name ? { organizationName: om.organization.name } : {}),
      role: om.role,
      projects: projectsByOrganization.get(om.organizationId) ?? [],
    }] : []),
  }
}

export const loadUserMemberships = async (
  prisma: PrismaClient,
  userId: string,
): Promise<MeMembership[]> => (await loadUserMembershipsWithInterfaces(prisma, userId)).memberships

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

/** A team's public picture on UnlikeOtherAI: the one supplied, else the address every team has. */
export const uoaTeamAvatarImageUrl = (teamId: string, value?: unknown): string | undefined => {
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
  entries: readonly UoaTeamDirectoryEntry[],
  activeTeamId: string | undefined,
): MeResponse['uoaTeams'] => {
  const teams = entries.map((entry) => ({
    ...entry,
    avatarImageUrl: uoaTeamAvatarImageUrl(entry.teamId, entry.avatarImageUrl),
    interface: DEFAULT_TEAM_INTERFACE,
    active: entry.teamId === activeTeamId,
  }))
  return teams.length > 0 ? teams : undefined
}

/** Live UOA directory with Nessie's interface attached to teams and invitations. */
export const loadUoaTeamDirectory = async (
  prisma: PrismaClient,
  _userId: string,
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
  const directory = await readCurrentUoaTeamDirectory(session.identity, deps)
  const teams = uoaTeamDirectoryFromEntries(
    directory.entries,
    session.identity?.teamId,
  )
  const inviteRows = directory.pendingInvites
  const interfaceOf = await readUoaTeamInterfaces(prisma, [...(teams ?? []), ...(inviteRows ?? [])])
  return {
    uoaPendingInvites: inviteRows?.map((invite) => ({ ...invite, interface: interfaceOf(invite) })),
    uoaTeams: teams?.map((team) => ({ ...team, interface: interfaceOf(team) })),
  }
}

export const buildMeResponse = async (
  prisma: PrismaClient,
  user: User,
  claims: SessionTokenClaims,
  config: NessieConfig,
  // App-owned custody/transport and matching ephemeral request admission; never durable membership data.
  uoaDirectoryRefreshDeps: UoaDirectoryRefreshDeps & { admittedActor?: AuthorizedActionContext } = {},
): Promise<MeResponse> => {
  const admitted = requestAdmissionFactsOf(uoaDirectoryRefreshDeps.admittedActor)
  const admittedMatches = Boolean(
    admitted
    && admitted.organizationId === claims.org
    && admitted.teamId === claims.team
    && admitted.userId === user.id,
  )
  const [membershipBundle, uoaDirectory, profile, canonicalRole, uoaTeamInterface, supervision, sectionPolicy,
    guest, projectId] = await Promise.all([
    claims.providerType === 'uoa'
      ? Promise.resolve({ memberships: [] as MeMembership[], interfaces: new Map<string, MeResponse['context']['teamInterface']>() })
      : loadUserMembershipsWithInterfaces(prisma, user.id, [parseTeamId(claims.team)]),
    loadUoaTeamDirectory(prisma, user.id, {
      identity: claims.uoaIdentity,
      organizationId: parseOrganizationId(claims.org),
      providerType: claims.providerType,
    }, uoaDirectoryRefreshDeps),
    claims.providerType === 'uoa' ? readCurrentUoaSelfProfile(claims.uoaIdentity, uoaDirectoryRefreshDeps)
      : { email: user.email, displayName: user.displayName, avatarUrl: user.avatarUrl ?? undefined },
    claims.providerType === 'uoa' && !uoaDirectoryRefreshDeps.admittedActor?.actor.roles?.[0]
      ? authorizeUoaRequest(claims.uoaIdentity?.organizationId ?? '', claims.uoaIdentity, uoaDirectoryRefreshDeps)
      : Promise.resolve(null),
    claims.providerType === 'uoa'
      ? readTeamInterface(prisma, parseTeamId(claims.team))
      : Promise.resolve(null),
    readMemberSupervision(prisma, { organizationId: claims.org, teamId: claims.team, userId: user.id }),
    admittedMatches
      ? Promise.resolve(admitted!.teamSectionPolicy)
      : readTeamSectionPolicy(prisma, claims.team, user.id),
    admittedMatches
      ? Promise.resolve(admitted!.isGuest)
      : isTeamGuest(prisma, { teamId: claims.team, userId: user.id }),
    admittedMatches && !admitted!.isGuest
      ? Promise.resolve(claims.proj)
      : guestSessionProject(prisma, { projectId: claims.proj, teamId: claims.team, userId: user.id }),
  ])
  const { memberships } = membershipBundle
  const teamInterface = uoaTeamInterface
    ?? membershipBundle.interfaces.get(parseTeamId(claims.team))
    ?? DEFAULT_TEAM_INTERFACE

  // Bound UI permissions use current canonical admission, never stale signed roles.
  let activeRole = memberships.find(membership => membership.organizationId === claims.org)?.role
  if (claims.providerType === 'uoa') {
    const actor = uoaDirectoryRefreshDeps.admittedActor
    if (actor && (actor.actor.actorType !== 'user' || actor.actor.actorId !== user.id
      || actor.tenant.organizationId !== claims.org
      || actor.tenant.teamId && actor.tenant.teamId !== claims.team
      || JSON.stringify(actor.actionContext.uoaIdentity) !== JSON.stringify(claims.uoaIdentity))) {
      throw new UoaSessionAdmissionError('refused')
    }
    activeRole = actor?.actor.roles?.[0]
    if (!activeRole) {
      if (canonicalRole?.status !== 'allowed') throw new UoaSessionAdmissionError(
        canonicalRole?.status === 'unavailable' ? 'unavailable' : 'refused')
      activeRole = canonicalRole.role
    }
  }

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
      ...profile,
      avatarAttachmentId: claims.providerType === 'uoa' ? undefined : user.avatarAttachmentId ?? undefined,
      pronouns: claims.providerType === 'uoa' ? undefined : user.pronouns ?? undefined,
      roleIds: activeRole ? [activeRole] : claims.roles,
      superAdmin: user.superAdmin,
      safeguardingReviewer: user.superAdmin && user.safeguardingReviewer,
      preferences,
    },
    session: {
      sessionId: claims.sid,
      issuedAt: new Date(claims.iat * 1000).toISOString(),
      expiresAt: new Date(claims.exp * 1000).toISOString(),
    },
    context: {
      organizationId: parseOrganizationId(claims.org),
      projectId: parseProjectId(projectId),
      teamId: parseTeamId(claims.team),
      teamInterface,
      allowedSections: allowedTeamSections(sectionPolicy),
      supervised: supervision !== null,
      ageBand: supervision?.ageBand ?? null,
      channelId: null,
      bootstrapMode: false,
      ...(guest ? { standing: 'guest' as const } : {}),
    },
    auth: {
      providerId: claims.providerId,
      providerType: claims.providerType,
      autoRedirectToSso: config.auth.autoRedirectToSso,
      ...(claims.providerType === 'uoa' && claims.uoaIdentity
        ? { uoaSubject: claims.uoaIdentity.subject } : {}),
    },
    features: { automaticMembership: config.automaticMembership.enabled, tables: config.teamData.enabled },
    memberships,
    ...(uoaTeams
      ? { uoaTeams }
      : {}),
    ...(uoaDirectory.uoaPendingInvites !== undefined
      ? { uoaPendingInvites: uoaDirectory.uoaPendingInvites }
      : {}),
  }
}
