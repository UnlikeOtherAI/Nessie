import type { AgentAccessCredential, Prisma, PrismaClient } from '@prisma/client'
import { resolveScopedSetting } from '@nessie/runtime'
import {
  AGENT_PAIRING_SETTING_KEY, agentPairingAllowed, AuthorizedActionContextSchema,
  type AuthorizedActionContext,
  type UoaSessionIdentity,
} from '@nessie/schemas'

import {
  lookupUoaPublicTeams,
  UOA_PUBLIC_TEAM_LOOKUP_MAXIMUM,
  UoaPublicTeamLookupUnavailableError,
} from '../uoa-public-team-lookup.js'
import { authorizeUoaRequest } from '../uoa-request-authorization.js'
import { admitsUoaSelectedTeam } from '../uoa-selected-team-admission.js'
import { readDelegatedCredentialAuthority } from '../uoa-delegated-credential-authority.js'
import type { AgentGrantDeps } from './agent-connection-grant.js'
import { replayableUoaIdentity, slideAgentCredentialExpiry } from './agent-credential.js'

/**
 * The teams one agent connection reaches, and the per-call proof that it
 * still may.
 *
 * A connection is approved in one team (the credential's own `teamId`) and
 * may carry further teams its person added on the approval screen
 * (`AgentAccessCredentialTeam`, recorded by authorization-teams.ts from a
 * session in each). Every tool call names one of them and runs as the person
 * in that team — never across teams in one call, because the team is the
 * data boundary.
 *
 * Membership is re-proved on every call, the way a team switch proves it
 * (`switchActorContext`, `assertUoaSessionAdmission`): for a team bound to
 * UnlikeOtherAI, UOA confirms the captured identity's live access to exactly
 * that team, and its organisation and team roles replace anything stored; for
 * a local team, the person must still be a member of the team and its
 * project. Leaving a team in UOA therefore ends the connection's reach into it
 * on the next call, not at expiry.
 */

// Bind a standing proof to the selected UOA team. The caller must still
// check that the proof covers all teams and that this team admits the user.
export function standingTeamIdentity(identity: UoaSessionIdentity, organizationId: string, teamId: string) {
  return { ...identity, organizationId, teamId }
}

export type AgentConnectionTeam = {
  /** The team the connection was approved in. */
  home: boolean
  standing?: boolean
  publicId?: string
  name: string
  projectId: string
  teamId: string
  uoaIdentity?: UoaSessionIdentity
}

/** Team names as UnlikeOtherAI shows them, by Nessie team id. A deleted team is left out. */
export const connectionTeamDisplayNames = async (
  prisma: PrismaClient, ids: string[], organizationId?: string, displayNames = true,
) => {
  const rows = await prisma.team.findMany({
    select: { id: true, name: true, externalOrgId: true, externalTeamId: true },
    where: { id: { in: ids }, ...(organizationId ? { project: { organizationId } } : {}) },
  })
  const names = new Map(rows.map(row => [row.id, row.externalTeamId ?? row.name ?? row.id]))
  if (!displayNames) return names
  const bound = rows.filter(row => row.externalOrgId && row.externalTeamId)
  for (let i = 0; i < bound.length; i += UOA_PUBLIC_TEAM_LOOKUP_MAXIMUM) {
    const batch = bound.slice(i, i + UOA_PUBLIC_TEAM_LOOKUP_MAXIMUM)
    let live: Awaited<ReturnType<typeof lookupUoaPublicTeams>>
    try {
      live = await lookupUoaPublicTeams(batch.map(row => row.externalTeamId!))
    } catch (error) {
      if (error instanceof UoaPublicTeamLookupUnavailableError) continue
      throw error
    }
    for (const row of batch) {
      const team = live.get(row.externalTeamId!)
      if (team && team.orgId === row.externalOrgId) names.set(row.id, team.teamName)
    }
  }
  return names
}

export const agentConnectionTeams = async (
  prisma: PrismaClient,
  credential: Pick<AgentAccessCredential, 'id' | 'projectId' | 'teamId' | 'uoaIdentity'>,
  displayNames = true,
): Promise<AgentConnectionTeam[]> => {
  const further = await prisma.agentAccessCredentialTeam.findMany({
    orderBy: { createdAt: 'asc' },
    select: { projectId: true, teamId: true, uoaIdentity: true },
    where: { credentialId: credential.id },
  })
  const listed = [
    ...(credential.teamId
      ? [{ home: true, projectId: credential.projectId, teamId: credential.teamId,
        uoaIdentity: credential.uoaIdentity }]
      : []),
    ...further
      .filter(({ teamId }) => teamId !== credential.teamId)
      .map((team) => ({ home: false, ...team })),
  ]
  const names = await connectionTeamDisplayNames(prisma, listed.map(team => team.teamId), undefined, displayNames)
  return listed
    // A deleted team has no data left to reach; it drops out of the list.
    .filter(({ teamId }) => names.has(teamId))
    .map(({ uoaIdentity, ...team }) => {
      const identity = replayableUoaIdentity(uoaIdentity)
      return { ...team, name: names.get(team.teamId)!,
        ...(identity ? { publicId: identity.teamId, uoaIdentity: identity } : {}) }
    })
}

export type AgentTeamAdmission =
  | { actorContext: AuthorizedActionContext; ok: true }
  | { code: 'AGENT_TEAM_REVOKED' | 'UOA_AUTHORIZATION_UNAVAILABLE'; message: string; ok: false }

const revoked = (team: AgentConnectionTeam): AgentTeamAdmission => ({
  code: 'AGENT_TEAM_REVOKED',
  message: `This connection can no longer reach the team "${team.name}". `
    + 'Reconnect the program from that team to restore it.',
  ok: false,
})

/** A further team's grant, renewed with UOA as this call's own use; shaped like a roster answer. */
const grantAuthorization = async (
  prisma: PrismaClient,
  input: { userId: string; organizationId: string; teamId: string; identity: UoaSessionIdentity },
  authorize: typeof authorizeUoaRequest,
  grantDeps: AgentGrantDeps | undefined,
  touch: boolean, credentialId?: string,
): Promise<Awaited<ReturnType<typeof authorizeUoaRequest>>> => {
  if (!grantDeps) return { status: 'forbidden' }
  const authority = await readDelegatedCredentialAuthority(prisma, { ...input,
    grant: { deps: grantDeps, touch } }, authorize)
  if (authority.status === 'unavailable') return { status: 'unavailable' }
  if (authority.status !== 'allowed') return { status: 'forbidden' }
  if (touch && credentialId && authority.expiresAt) {
    await slideAgentCredentialExpiry(prisma, credentialId, authority.expiresAt)
  }
  // The renewal already admitted exactly this team (readDelegatedCredentialAuthority checks it).
  return { status: 'allowed', role: authority.role, teamRoles: authority.teamRoles,
    externalTeamIds: [input.identity.teamId], ...(authority.guest ? { guest: authority.guest } : {}) }
}

export const readAgentTeamState = async (
  prisma: Prisma.TransactionClient, userId: string, team: Pick<AgentConnectionTeam, 'teamId' | 'projectId'>,
) => {
  const [row, teamMember, projectMember] = await Promise.all([
    prisma.team.findUnique({
      select: {
        externalOrgId: true,
        externalTeamId: true,
        projectId: true,
        systemManaged: true,
        project: { select: { deletedAt: true, archivedAt: true, organizationId: true } },
      },
      where: { id: team.teamId },
    }),
    prisma.teamMember.findUnique({ where: { teamId_userId: { teamId: team.teamId, userId } } }),
    prisma.projectMember.findUnique({ where: { projectId_userId: { projectId: team.projectId, userId } } }),
  ])
  if (!row || row.project.deletedAt) {
    return null
  }

  const organizationId = row.project.organizationId
  const organization = await prisma.organization.findUnique({ select: { externalOrgId: true },
    where: { id: organizationId } })
  if (!organization) return null
  const pairing = await resolveScopedSetting(prisma, { organizationId, teamId: team.teamId, userId },
    AGENT_PAIRING_SETTING_KEY)
  if (!agentPairingAllowed(pairing.value)) return null
  const bound = Boolean(organization.externalOrgId || row.externalOrgId || row.externalTeamId)
  if (!bound && (!teamMember || !projectMember)) return null
  return { organizationId, organization, row, bound }
}

/** The person's context in one of the connection's teams, if they may still act there. */
export const admitAgentTeam = async (
  prisma: PrismaClient,
  input: { base: AuthorizedActionContext; team: AgentConnectionTeam },
  authorize = authorizeUoaRequest,
  /** Renews a further team's own grant on this call, so its idle clock follows that team's use. */
  grantDeps?: AgentGrantDeps,
  touch = true,
): Promise<AgentTeamAdmission> => {
  const { base, team } = input
  const userId = base.actor.actorId
  const state = await readAgentTeamState(prisma, userId, team)
  if (!state) return revoked(team)
  const { organizationId, organization, row, bound } = state
  const credentialId = base.actionContext.agentCredentialId
  if (credentialId && organizationId !== base.tenant.organizationId && await prisma.agentAccessCredential.count({
    where: { id: credentialId, blockedOrgIds: { has: organizationId } },
  })) return revoked(team)
  let roles = base.actor.roles
  let uoaTeamRoles: Record<string, string> | undefined
  if (bound) {
    const identity = team.uoaIdentity
    if (
      !organization?.externalOrgId
      || identity?.organizationId !== organization.externalOrgId
      || identity.teamId !== row.externalTeamId
    ) return revoked(team)
    const custody = identity.assuranceCredentialId ? await prisma.uoaAssuranceCredential.findUnique({
      where: { id: identity.assuranceCredentialId }, select: { kind: true } }) : null
    const authorization = custody?.kind === 'agent_grant'
      ? await grantAuthorization(prisma, { userId, organizationId,
        teamId: team.teamId, identity }, authorize, grantDeps, touch,
        identity.assuranceCredentialId === base.actionContext.uoaIdentity?.assuranceCredentialId
          ? credentialId : undefined)
      : await authorize(organization.externalOrgId, identity)
    if (authorization.status === 'unavailable') {
      return {
        code: 'UOA_AUTHORIZATION_UNAVAILABLE',
        message: 'UnlikeOtherAI could not verify access to this team just now. Retry the call.',
        ok: false,
      }
    }
    if (authorization.status !== 'allowed' || !(await admitsUoaSelectedTeam(prisma, {
      externalOrganizationId: organization.externalOrgId,
      organizationId,
      teamId: team.teamId,
      userId,
    }, authorization))) return revoked(team)
    roles = [authorization.role]
    uoaTeamRoles = authorization.teamRoles ?? {}
  } else {
    if (!roles?.length || organizationId !== base.tenant.organizationId) {
      const authority = await readDelegatedCredentialAuthority(prisma, { organizationId, userId,
        teamId: team.teamId, identity: null })
      if (authority.status !== 'allowed') return revoked(team)
      roles = [authority.role]
    }
  }

  // The base context is the approving team's; every team-bound fact in it is
  // replaced, and the identity of another team never survives into this one.
  const actionContext = { ...base.actionContext }
  delete actionContext.uoaIdentity
  delete actionContext.uoaTeamRoles
  return {
    actorContext: AuthorizedActionContextSchema.parse({
      actionContext: {
        ...actionContext,
        ...(team.uoaIdentity ? { uoaIdentity: team.uoaIdentity } : {}),
        ...(uoaTeamRoles ? { uoaTeamRoles } : {}),
      },
      actor: { ...base.actor, roles },
      tenant: { organizationId, projectId: team.projectId, teamId: team.teamId },
    }),
    ok: true,
  }
}

export type ConnectionTeamName = { id: string; name: string }

/** Each connection's teams by name, the approving team first, for the Programs lists. */
export const connectionTeamNames = async (
  prisma: PrismaClient,
  credentials: Pick<AgentAccessCredential, 'id' | 'teamId'>[],
  organizationId?: string,
): Promise<Map<string, ConnectionTeamName[]>> => {
  const further = await prisma.agentAccessCredentialTeam.findMany({
    orderBy: { createdAt: 'asc' },
    select: { credentialId: true, teamId: true },
    where: { credentialId: { in: credentials.map(({ id }) => id) } },
  })
  const teamIds = new Map(credentials.map((credential) => [
    credential.id,
    credential.teamId ? [credential.teamId] : [],
  ]))
  for (const row of further) {
    const ids = teamIds.get(row.credentialId)
    if (ids && !ids.includes(row.teamId)) ids.push(row.teamId)
  }
  const names = await connectionTeamDisplayNames(prisma, [...new Set([...teamIds.values()].flat())], organizationId)
  return new Map([...teamIds].map(([credentialId, ids]) => [
    credentialId,
    ids.flatMap((id) => (names.has(id) ? [{ id, name: names.get(id)! }] : [])),
  ]))
}
