import type { Executor, PrismaClient } from '@prisma/client'
import { z } from 'zod'
import {
  createUoaSubjectAssertion, currentTeamAuthority, freshTeamAuthority,
  loadUoaDelegatedIdentitySettings, requestUoaOrganization,
  type UoaOrgRequestDeps, type UoaDelegatedIdentitySettings,
} from '@nessie/runtime'
import { ExecutorError, EXECUTOR_ERROR_CODES, type PairingClaimAuthority } from '@nessie/executor-manage'
import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'
import { parseUoaTeamDirectoryPayload } from './uoa-team-directory.js'

function refuse(): never {
  throw new ExecutorError(EXECUTOR_ERROR_CODES.SCOPE_ENTITLEMENT_DENIED, 'Your organisation or team access is unavailable.')
}
const LiveOrgSchema = z.object({ org: z.object({
  org_id: z.string(), org_role: z.enum(['owner', 'admin', 'member']), teams: z.array(z.string()),
}) })

/** Response-only names and project options for the original admitted Team. */
export const executorPairingAuthority = async (
  prisma: PrismaClient, input: { organizationId: string; userId: string; identity?: UoaSessionIdentity },
  deps: UoaOrgRequestDeps & { settings?: UoaDelegatedIdentitySettings | null } = {},
): Promise<PairingClaimAuthority> => {
  if (!currentTeamAuthority()) refuse()
  const original = await freshTeamAuthority()
  const { scope, uoaIdentity: identity } = original
  const settings = deps.settings === undefined ? loadUoaDelegatedIdentitySettings() : deps.settings
  if (scope.authorityKind !== 'human_session' || scope.principalKind !== 'user'
    || scope.principalId !== input.userId || scope.organizationId !== input.organizationId
    || !identity || !settings || identity.tokenVersion === null
    || input.identity?.subject !== identity.subject || input.identity.tokenVersion !== identity.tokenVersion
    || input.identity.organizationId !== identity.organizationId || input.identity.teamId !== identity.teamId) refuse()
  const payload = await requestUoaOrganization(settings, '/org/me', { method: 'GET' }, {
    ...deps,
    subjectAssertion: createUoaSubjectAssertion(settings, identity, `${settings.authBaseUrl}/org`),
  })
  const live = await original.refresh()
  const parsed = LiveOrgSchema.safeParse(payload)
  if (!parsed.success || parsed.data.org.org_id !== identity.organizationId
    || !parsed.data.org.teams.includes(identity.teamId)) refuse()
  const entry = parseUoaTeamDirectoryPayload(payload, settings.authBaseUrl)?.entries.find((candidate) =>
    candidate.organizationId === identity.organizationId && candidate.teamId === identity.teamId)
  if (!entry?.orgName) refuse()
  const manager = live.organizationRole === 'owner' || live.organizationRole === 'admin'
  const projects = await prisma.project.findMany({ where: {
    organizationId: scope.organizationId, teamId: scope.teamId, deletedAt: null, channelRoot: false,
    ...(!manager ? { members: { some: { userId: scope.principalId, role: { in: ['owner', 'admin'] } } } } : {}),
  }, select: { id: true } })
  await original.refresh()
  const projectIds = projects.map((project) => project.id)
  return { userId: scope.principalId, projectIds, options: {
    organization: { id: scope.organizationId, name: entry.orgName },
    teams: [{ id: identity.teamId, name: entry.label, projectIds }],
    scopes: ['private', ...(projectIds.length ? ['project' as const] : [])],
  } }
}

export const pairingAuthorityForActor = async (prisma: PrismaClient, actor: AuthorizedActionContext) => {
  if (actor.actor.actorType !== 'user' || actor.actionContext.agentCredentialId) refuse()
  const original = await freshTeamAuthority()
  if (actor.tenant.teamId !== original.scope.teamId || actor.tenant.organizationId !== original.scope.organizationId
    || actor.actor.actorId !== original.scope.principalId) refuse()
  const authority = await executorPairingAuthority(prisma, {
    organizationId: actor.tenant.organizationId, userId: actor.actor.actorId, identity: actor.actionContext.uoaIdentity,
  })
  return { ...authority, options: { ...authority.options, scopes: ['private' as const] } }
}

/** A machine token alone cannot reconstruct its pairing owner's human source. */
export const executorPairingNames = async (prisma: PrismaClient, executor: Executor) => {
  if (!currentTeamAuthority()) refuse()
  const original = await freshTeamAuthority()
  if (original.scope.authorityKind !== 'human_session' || original.scope.principalKind !== 'user'
    || original.scope.principalId !== executor.pairingOwnerUserId
    || original.scope.organizationId !== executor.organizationId
    || (executor.pairingTeamId !== original.scope.teamId
      && executor.pairingTeamId !== original.scope.externalTeamId)) refuse()
  const authority = await executorPairingAuthority(prisma, {
    organizationId: executor.organizationId, userId: executor.pairingOwnerUserId,
    identity: original.uoaIdentity ?? undefined,
  })
  const team = authority.options.teams[0]
  if (!team || !authority.options.scopes.includes(executor.scopeKind)
    || (executor.scopeKind === 'project' && !authority.projectIds.includes(executor.projectId ?? ''))) refuse()
  await original.refresh()
  return { organization: authority.options.organization, team: { id: team.id, name: team.name } }
}
