import type { PrismaClient, User } from '@prisma/client'
import type { AuthProviderConfig, NessieConfig } from '@nessie/config'
import { parseOrganizationId, parseProjectId, parseTeamId, parseUserId, isAdminRole,
  type AuthorizedActionContext, type AuthProviderResponseType, type MeMembership, type MeResponse,
  type UoaSessionIdentity } from '@nessie/schemas'
import { TeamScopeError } from '@nessie/db'
import { freshTeamAuthority, isUoaDeploymentConfigured, loadUoaDelegatedIdentitySettings,
  readCurrentTeamDescriptor, readUoaOrgMe,
  type TeamAdmissionDependencies } from '@nessie/runtime'
import { z } from 'zod'

import type { SessionTokenClaims } from '../auth/session.js'
import type { AuthProviderDescriptor } from '../contracts/auth.js'
import { buildAdmittedMeResponse } from './admitted-me-response.js'
import { parseUoaTeamDirectoryPayload } from './uoa-team-directory.js'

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

/** A local password is an explicit no-IdP capability, never a parallel SSO lane. */
export const localPasswordAuthEnabled = (config: NessieConfig): boolean =>
  config.mode === 'local' && !config.auth.providers.some((provider) => provider.enabled)
  && !isUoaDeploymentConfigured()

export const listAuthProviders = (config: NessieConfig): AuthProviderDescriptor[] => {
  const configuredProviders = config.auth.providers.map((provider) => ({
    providerId: provider.providerId,
    type: provider.type as AuthProviderResponseType,
    label: provider.label,
    enabled: provider.enabled,
    autoRedirect: provider.autoRedirect,
    url: resolveProviderUrl(provider),
  }))

  return localPasswordAuthEnabled(config) ? [createLocalProvider(), ...configuredProviders] : configuredProviders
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

/** Product memberships contain only Projects in the genuinely admitted original Team. */
export const loadUserMemberships = async (prisma: PrismaClient, userId: string): Promise<MeMembership[]> => {
  const current = await freshTeamAuthority()
  const scope = current.scope
  if (scope.principalKind !== 'user' || scope.principalId !== userId) throw new TeamScopeError()
  const role = z.enum(['owner', 'admin', 'member']).parse(current.organizationRole)
  const team = await readCurrentTeamDescriptor()
  const projects = await prisma.project.findMany({ where: { organizationId: scope.organizationId,
    teamId: scope.teamId, deletedAt: null, channelRoot: false,
    ...(!isAdminRole(role) ? { OR: [{ visibility: 'public' }, { members: { some: { userId } } }] } : {}),
  }, select: { id: true, name: true } })
  await freshTeamAuthority()
  return [{ organizationId: parseOrganizationId(scope.organizationId), role,
    projects: projects.map((project) => ({ projectId: parseProjectId(project.id), projectName: project.name,
      teams: [{ teamId: parseTeamId(scope.teamId), teamName: team.name }] })) }]
}

/** A directory is live UOA metadata for this already-admitted person, never saved hierarchy. */
export const loadUoaTeamDirectory = async (
  _prisma: PrismaClient, userId: string,
  session: { identity?: UoaSessionIdentity; organizationId: string; providerType: AuthProviderResponseType },
  deps: Omit<TeamAdmissionDependencies<string>, 'resolveAuthority' | 'confirmLiveAuthority'> = {},
): Promise<Pick<MeResponse, 'uoaTeams' | 'uoaPendingInvites'>> => {
  const current = await freshTeamAuthority()
  if (current.scope.principalId !== userId || current.scope.organizationId !== session.organizationId) {
    throw new TeamScopeError()
  }
  if (!current.uoaIdentity) return {}
  const identity = current.uoaIdentity
  if (!session.identity || session.identity.subject !== identity.subject
    || session.identity.organizationId !== identity.organizationId || session.identity.teamId !== identity.teamId
    || session.identity.tokenVersion !== identity.tokenVersion) throw new TeamScopeError()
  const settings = deps.settings === undefined ? loadUoaDelegatedIdentitySettings() : deps.settings
  if (!settings) throw new TeamScopeError()
  const directory = parseUoaTeamDirectoryPayload(await readUoaOrgMe(settings, identity, deps), settings.authBaseUrl)
  if (!directory) throw new TeamScopeError()
  await freshTeamAuthority()
  return { uoaPendingInvites: directory.pendingInvites, uoaTeams: directory.entries.map((row) => ({ ...row,
    active: row.organizationId === identity.organizationId && row.teamId === identity.teamId,
    ...(row.organizationId === identity.organizationId && row.teamId === identity.teamId
      ? { avatarTeamId: parseTeamId(current.scope.teamId) } : {}),
  })) }
}

/** Kept for existing profile callers; persisted SSO profile columns are never consumed. */
export const buildMeResponse = async (
  prisma: PrismaClient, user: Pick<User, 'id'>, claims: SessionTokenClaims, config: NessieConfig,
  deps: Omit<TeamAdmissionDependencies<string>, 'resolveAuthority' | 'confirmLiveAuthority'> = {},
): Promise<MeResponse> => {
  if (user.id !== (await freshTeamAuthority()).scope.principalId) throw new TeamScopeError()
  return buildAdmittedMeResponse(prisma, claims, config, deps)
}
