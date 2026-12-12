import type { AgentAccessCredential, PrismaClient } from '@prisma/client'
import { parseAgentAccessCredentialTeams } from '@nessie/db'
import { resolveScopedSetting } from '@nessie/runtime'
import {
  AGENT_PAIRING_SETTING_KEY, agentPairingAllowed, AuthorizedActionContextSchema,
  type AuthorizedActionContext,
  type UoaSessionIdentity,
} from '@nessie/schemas'

import { lookupUoaPublicTeams, UOA_PUBLIC_TEAM_LOOKUP_MAXIMUM } from '../uoa-public-team-lookup.js'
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

const teamNames = async (prisma: PrismaClient, ids: string[], organizationId?: string, displayNames = true) => {
  const rows = await prisma.team.findMany({
    select: { id: true, name: true, externalOrgId: true, externalTeamId: true },
    where: { id: { in: ids }, ...(organizationId ? { project: { organizationId } } : {}) },
  })
  const names = new Map(rows.map(row => [row.id, row.externalTeamId ?? row.name ?? row.id]))
  if (!displayNames) return names
  const bound = rows.filter(row => row.externalOrgId && row.externalTeamId)
  for (let i = 0; i < bound.length; i += UOA_PUBLIC_TEAM_LOOKUP_MAXIMUM) {
    const batch = bound.slice(i, i + UOA_PUBLIC_TEAM_LOOKUP_MAXIMUM)
    const live = await lookupUoaPublicTeams(batch.map(row => row.externalTeamId!))
    for (const row of batch) {
      const team = live.get(row.externalTeamId!)
      if (team && team.orgId === row.externalOrgId) names.set(row.id, team.teamName)
    }
  }
  return names
}

export const agentConnectionTeams = async (
  prisma: PrismaClient,
  credential: Pick<AgentAccessCredential, 'id' | 'projectId' | 'teamId' | 'uoaIdentity'> & { teams?: AgentAccessCredential['teams'] },
  displayNames = true,
): Promise<AgentConnectionTeam[]> => {
  const rawTeams = credential.teams !== undefined
    ? credential.teams
    : (await prisma.agentAccessCredential.findUnique({ where: { id: credential.id }, select: { teams: true } }))?.teams
  const further = parseAgentAccessCredentialTeams(rawTeams)
    .sort((left, right) => left.createdAt.getTime() - right.createdAt.getTime())
  const listed = [
    ...(credential.teamId
      ? [{ home: true, projectId: credential.projectId, teamId: credential.teamId,
        uoaIdentity: credential.uoaIdentity }]
      : []),
    ...further
      .filter(({ teamId }) => teamId !== credential.teamId)
      .map((team) => ({ home: false, ...team })),
  ]
  const names = await teamNames(prisma, listed.map(team => team.teamId), undefined, displayNames)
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
  grantDeps: AgentGrantDeps | undefined,
  touch: boolean, credentialId?: string,
): Promise<Awaited<ReturnType<typeof authorizeUoaRequest>>> => {
  if (!grantDeps) return { status: 'forbidden' }
  const authority = await readDelegatedCredentialAuthority(prisma, { ...input,
    grant: { deps: grantDeps, touch } })
  if (authority.status === 'unavailable') return { status: 'unavailable' }
  if (authority.status !== 'allowed') return { status: 'forbidden' }
  if (touch && credentialId && authority.expiresAt) {
    await slideAgentCredentialExpiry(prisma, credentialId, authority.expiresAt)
  }
  // The renewal already admitted exactly this team (readDelegatedCredentialAuthority checks it).
  return { status: 'allowed', role: authority.role, teamRoles: authority.teamRoles,
    externalTeamIds: [input.identity.teamId] }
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
  const [row, teamMember, projectMember] = await Promise.all([
    prisma.team.findUnique({
      select: {
        externalOrgId: true,
        externalTeamId: true,
        project: { select: { deletedAt: true, organizationId: true } },
      },
      where: { id: team.teamId },
    }),
    prisma.teamMember.findUnique({ where: { teamId_userId: { teamId: team.teamId, userId } } }),
    prisma.projectMember.findUnique({ where: { projectId_userId: { projectId: team.projectId, userId } } }),
  ])
  if (!row || row.project.deletedAt) {
    return revoked(team)
  }

  const organizationId = row.project.organizationId
  const organization = await prisma.organization.findUnique({ select: { externalOrgId: true },
    where: { id: organizationId } })
  if (!organization) return revoked(team)
  const pairing = await resolveScopedSetting(prisma, { organizationId, teamId: team.teamId, userId },
    AGENT_PAIRING_SETTING_KEY)
  if (!agentPairingAllowed(pairing.value)) return revoked(team)
  const credentialId = base.actionContext.agentCredentialId
  if (credentialId && organizationId !== base.tenant.organizationId && await prisma.agentAccessCredential.count({
    where: { id: credentialId, blockedOrgIds: { has: organizationId } },
  })) return revoked(team)
  let roles = base.actor.roles
  let uoaTeamRoles: Record<string, string> | undefined
  if (organization?.externalOrgId || row.externalOrgId || row.externalTeamId) {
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
        teamId: team.teamId, identity }, grantDeps, touch,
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
    }, authorization))) return revoked(team)
    roles = [authorization.role]
    uoaTeamRoles = authorization.teamRoles ?? {}
  } else {
    if (!teamMember || !projectMember) return revoked(team)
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
  credentials: Array<Pick<AgentAccessCredential, 'id' | 'teamId'> & { teams?: AgentAccessCredential['teams'] }>,
  organizationId?: string,
): Promise<Map<string, ConnectionTeamName[]>> => {
  const missingIds = credentials.filter((c) => c.teams === undefined).map(({ id }) => id)
  const fetched = missingIds.length > 0
    ? await prisma.agentAccessCredential.findMany({
        select: { id: true, teams: true },
        where: { id: { in: missingIds } },
      })
    : []
  const teamsById = new Map(fetched.map((row) => [row.id, row.teams]))
  const teamIds = new Map(credentials.map((credential) => [
    credential.id,
    credential.teamId ? [credential.teamId] : [],
  ]))
  for (const credential of credentials) {
    const rawTeams = credential.teams !== undefined ? credential.teams : teamsById.get(credential.id)
    const further = parseAgentAccessCredentialTeams(rawTeams)
      .sort((left, right) => left.createdAt.getTime() - right.createdAt.getTime())
    const ids = teamIds.get(credential.id)
    for (const row of further) {
      if (ids && !ids.includes(row.teamId)) ids.push(row.teamId)
    }
  }
  const names = await teamNames(prisma, [...new Set([...teamIds.values()].flat())], organizationId)
  return new Map([...teamIds].map(([credentialId, ids]) => [
    credentialId,
    ids.flatMap((id) => (names.has(id) ? [{ id, name: names.get(id)! }] : [])),
  ]))
}
