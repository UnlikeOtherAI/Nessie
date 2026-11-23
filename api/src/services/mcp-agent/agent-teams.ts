import type { AgentAccessCredential, PrismaClient } from '@prisma/client'
import {
  AuthorizedActionContextSchema,
  type AuthorizedActionContext,
  type UoaSessionIdentity,
} from '@nessie/schemas'

import { authorizeUoaRequest } from '../uoa-request-authorization.js'
import { admitsUoaSelectedTeam } from '../uoa-selected-team-admission.js'
import { readDelegatedCredentialAuthority } from '../uoa-delegated-credential-authority.js'
import type { AgentGrantDeps } from './agent-connection-grant.js'
import { replayableUoaIdentity } from './agent-credential.js'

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
  name: string
  projectId: string
  teamId: string
  uoaIdentity?: UoaSessionIdentity
}

export const agentConnectionTeams = async (
  prisma: PrismaClient,
  credential: Pick<AgentAccessCredential, 'id' | 'projectId' | 'teamId' | 'uoaIdentity'>,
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
  const names = new Map((await prisma.team.findMany({
    select: { id: true, name: true },
    where: { id: { in: listed.map(({ teamId }) => teamId) } },
  })).map((team) => [team.id, team.name]))
  return listed
    // A deleted team has no data left to reach; it drops out of the list.
    .filter(({ teamId }) => names.has(teamId))
    .map(({ uoaIdentity, ...team }) => {
      const identity = replayableUoaIdentity(uoaIdentity)
      return { ...team, name: names.get(team.teamId)!, ...(identity ? { uoaIdentity: identity } : {}) }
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
  input: { userId: string; organizationId: string; teamId: string; identity: { teamId: string } },
  grantDeps: AgentGrantDeps | undefined,
): Promise<Awaited<ReturnType<typeof authorizeUoaRequest>>> => {
  if (!grantDeps) return { status: 'forbidden' }
  const authority = await readDelegatedCredentialAuthority(prisma, { ...input,
    grant: { deps: grantDeps, touch: true } })
  if (authority.status === 'unavailable') return { status: 'unavailable' }
  if (authority.status !== 'allowed') return { status: 'forbidden' }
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
): Promise<AgentTeamAdmission> => {
  const { base, team } = input
  const userId = base.actor.actorId
  const [organization, row, teamMember, projectMember] = await Promise.all([
    prisma.organization.findUnique({
      select: { externalOrgId: true },
      where: { id: base.tenant.organizationId },
    }),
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
  if (!row || row.project.deletedAt || row.project.organizationId !== base.tenant.organizationId) {
    return revoked(team)
  }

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
      ? await grantAuthorization(prisma, { userId, organizationId: base.tenant.organizationId,
        teamId: team.teamId, identity }, grantDeps)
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
      organizationId: base.tenant.organizationId,
      teamId: team.teamId,
    }, authorization))) return revoked(team)
    roles = [authorization.role]
    uoaTeamRoles = authorization.teamRoles ?? {}
  } else if (!teamMember || !projectMember) {
    return revoked(team)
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
      tenant: { organizationId: base.tenant.organizationId, projectId: team.projectId, teamId: team.teamId },
    }),
    ok: true,
  }
}

export type ConnectionTeamName = { id: string; name: string }

/** Each connection's teams by name, the approving team first, for the Programs lists. */
export const connectionTeamNames = async (
  prisma: PrismaClient,
  credentials: Pick<AgentAccessCredential, 'id' | 'teamId'>[],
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
  const names = new Map((await prisma.team.findMany({
    select: { id: true, name: true },
    where: { id: { in: [...new Set([...teamIds.values()].flat())] } },
  })).map((team) => [team.id, team.name]))
  return new Map([...teamIds].map(([credentialId, ids]) => [
    credentialId,
    ids.flatMap((id) => (names.has(id) ? [{ id, name: names.get(id)! }] : [])),
  ]))
}
